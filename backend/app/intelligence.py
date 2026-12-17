"""TRAFFIX Intelligence Data Hub.

The Data Hub is the controlled entry point for learning information. It keeps
sources, datasets, versions, assets and quality checks in the local database,
while storing uploaded files outside the database.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import (
    Column,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
    insert,
    select,
    update,
)
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import IntegrityError

from . import accounts
from .accounts import require_user

router = APIRouter()
metadata = MetaData()

data_sources = Table(
    "data_sources",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", String(160), nullable=False),
    Column("domain", String(20), nullable=False),
    Column("source_type", String(40), nullable=False),
    Column("description", Text, nullable=False, default=""),
    Column("jurisdiction", String(120), nullable=False, default=""),
    Column("origin_url", String(500), nullable=False, default=""),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
)
datasets = Table(
    "datasets",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", String(160), nullable=False),
    Column("domain", String(20), nullable=False),
    Column("description", Text, nullable=False, default=""),
    Column("status", String(20), nullable=False, default="draft"),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
)
dataset_versions = Table(
    "dataset_versions",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("dataset_id", String(36), ForeignKey("datasets.id"), nullable=False),
    Column("version", String(80), nullable=False),
    Column("label", String(160), nullable=False, default=""),
    Column("status", String(20), nullable=False, default="draft"),
    Column("notes", Text, nullable=False, default=""),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
    UniqueConstraint("dataset_id", "version", name="uq_dataset_version"),
)
data_assets = Table(
    "data_assets",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("dataset_id", String(36), ForeignKey("datasets.id"), nullable=False),
    Column("source_id", String(36), ForeignKey("data_sources.id"), nullable=False),
    Column("asset_type", String(40), nullable=False),
    Column("filename", String(255), nullable=False),
    Column("storage_path", Text, nullable=False),
    Column("size_bytes", Integer, nullable=False),
    Column("sha256", String(64), nullable=False, unique=True),
    Column("metadata_json", Text, nullable=False, default="{}"),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
)
data_quality_checks = Table(
    "data_quality_checks",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("dataset_id", String(36), ForeignKey("datasets.id"), nullable=False),
    Column("dataset_version_id", String(36), ForeignKey("dataset_versions.id")),
    Column("check_type", String(40), nullable=False),
    Column("status", String(20), nullable=False, default="pending"),
    Column("details_json", Text, nullable=False, default="{}"),
    Column("recorded_by", String(36)),
    Column("reviewed_by", String(36)),
    Column("reviewed_at", String(40)),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
)


class _State:
    engine: Engine | None = None
    data_dir: Path | None = None


state = _State()


def configure(engine: Engine, data_dir: Path) -> None:
    state.engine = engine
    state.data_dir = data_dir.resolve()
    metadata.create_all(engine)


def _engine() -> Engine:
    if state.engine is None:
        raise RuntimeError("intelligence.configure(engine, data_dir) has not been called")
    return state.engine


def _data_dir() -> Path:
    if state.data_dir is None:
        raise RuntimeError("intelligence.configure(engine, data_dir) has not been called")
    return state.data_dir


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _require_reviewer(user: dict) -> None:
    if user["role"] not in accounts.REVIEW_ROLES:
        raise HTTPException(
            status_code=403,
            detail="A reviewer, engineer or administrator must perform this action.",
        )


def _require_dataset(connection: Connection, dataset_id: str) -> dict:
    row = connection.execute(
        select(datasets).where(datasets.c.id == dataset_id)
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return dict(row)


def _require_version(
    connection: Connection, dataset_id: str, version_id: str
) -> dict:
    row = connection.execute(
        select(dataset_versions).where(
            dataset_versions.c.id == version_id,
            dataset_versions.c.dataset_id == dataset_id,
        )
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Dataset version not found")
    return dict(row)


def _resolve_people(connection: Connection, rows: list[dict]) -> list[dict]:
    ids = [
        row.get("created_by") or row.get("recorded_by")
        for row in rows
        if row.get("created_by") or row.get("recorded_by")
    ]
    names = accounts.people(connection, ids)
    resolved = []
    for row in rows:
        item = dict(row)
        for key in ("created_by", "recorded_by", "reviewed_by"):
            if key in item:
                item[key] = names.get(item[key])
        resolved.append(item)
    return resolved


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DatasetCreate(_Strict):
    name: str = Field(min_length=2, max_length=160)
    domain: Literal["engineering", "project", "local"]
    description: str = Field(default="", max_length=3000)


class DatasetVersionCreate(_Strict):
    version: str = Field(min_length=1, max_length=80)
    label: str = Field(default="", max_length=160)
    notes: str = Field(default="", max_length=3000)


class QualityCheckCreate(_Strict):
    check_type: str = Field(min_length=2, max_length=40)
    dataset_version_id: str | None = None
    details: dict = Field(default_factory=dict)


class QualityCheckReview(_Strict):
    status: Literal["passed", "failed"]
    details: dict = Field(default_factory=dict)


@router.post("/api/intelligence/datasets", status_code=201)
def create_dataset(
    payload: DatasetCreate, user: dict = Depends(require_user)
) -> dict:
    now = _now()
    dataset = {
        "id": str(uuid4()),
        "name": payload.name.strip(),
        "domain": payload.domain,
        "description": payload.description.strip(),
        "status": "draft",
        "created_by": user["id"],
        "created_at": now,
        "updated_at": now,
    }
    with _engine().begin() as connection:
        connection.execute(insert(datasets).values(**dataset))
    return {**dataset, "created_by": accounts.person(user)}


@router.get("/api/intelligence/datasets")
def list_datasets(_: dict = Depends(require_user)) -> list[dict]:
    with _engine().connect() as connection:
        rows = connection.execute(
            select(datasets).order_by(datasets.c.created_at.desc())
        ).mappings().all()
        result = _resolve_people(connection, [dict(row) for row in rows])
        versions = connection.execute(
            select(dataset_versions).order_by(dataset_versions.c.created_at.desc())
        ).mappings().all()
        version_rows = _resolve_people(connection, [dict(row) for row in versions])
    by_dataset: dict[str, list[dict]] = {}
    for version in version_rows:
        by_dataset.setdefault(version["dataset_id"], []).append(version)
    for dataset in result:
        dataset["versions"] = by_dataset.get(dataset["id"], [])
    return result


@router.post("/api/intelligence/datasets/{dataset_id}/version", status_code=201)
def create_dataset_version(
    dataset_id: str,
    payload: DatasetVersionCreate,
    user: dict = Depends(require_user),
) -> dict:
    now = _now()
    version = {
        "id": str(uuid4()),
        "dataset_id": dataset_id,
        "version": payload.version.strip(),
        "label": payload.label.strip(),
        "status": "draft",
        "notes": payload.notes.strip(),
        "created_by": user["id"],
        "created_at": now,
    }
    with _engine().begin() as connection:
        _require_dataset(connection, dataset_id)
        try:
            connection.execute(insert(dataset_versions).values(**version))
        except IntegrityError as error:
            raise HTTPException(
                status_code=409,
                detail="A version with this name already exists for this dataset.",
            ) from error
    return {**version, "created_by": accounts.person(user)}


@router.post("/api/intelligence/datasets/{dataset_id}/quality", status_code=201)
def create_quality_check(
    dataset_id: str,
    payload: QualityCheckCreate,
    user: dict = Depends(require_user),
) -> dict:
    now = _now()
    check = {
        "id": str(uuid4()),
        "dataset_id": dataset_id,
        "dataset_version_id": payload.dataset_version_id,
        "check_type": payload.check_type.strip(),
        "status": "pending",
        "details_json": json.dumps(payload.details),
        "recorded_by": user["id"],
        "reviewed_by": None,
        "reviewed_at": None,
        "created_at": now,
        "updated_at": now,
    }
    with _engine().begin() as connection:
        _require_dataset(connection, dataset_id)
        if payload.dataset_version_id:
            _require_version(connection, dataset_id, payload.dataset_version_id)
        connection.execute(insert(data_quality_checks).values(**check))
    check["details"] = json.loads(check.pop("details_json"))
    check["recorded_by"] = accounts.person(user)
    return check


@router.get("/api/intelligence/datasets/{dataset_id}/quality")
def list_quality_checks(
    dataset_id: str, _: dict = Depends(require_user)
) -> list[dict]:
    with _engine().connect() as connection:
        _require_dataset(connection, dataset_id)
        rows = connection.execute(
            select(data_quality_checks)
            .where(data_quality_checks.c.dataset_id == dataset_id)
            .order_by(data_quality_checks.c.created_at.desc())
        ).mappings().all()
        result = _resolve_people(connection, [dict(row) for row in rows])
    for item in result:
        item["details"] = json.loads(item.pop("details_json"))
    return result


@router.patch("/api/intelligence/quality/{check_id}")
def review_quality_check(
    check_id: str,
    payload: QualityCheckReview,
    user: dict = Depends(require_user),
) -> dict:
    _require_reviewer(user)
    now = _now()
    with _engine().begin() as connection:
        row = connection.execute(
            select(data_quality_checks).where(data_quality_checks.c.id == check_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Quality check not found")
        connection.execute(
            update(data_quality_checks)
            .where(data_quality_checks.c.id == check_id)
            .values(
                status=payload.status,
                details_json=json.dumps(payload.details),
                reviewed_by=user["id"],
                reviewed_at=now,
                updated_at=now,
            )
        )
        recorded_by = accounts.people(
            connection, [row["recorded_by"]]
        ).get(row["recorded_by"])
    updated = dict(row)
    updated.update(
        status=payload.status,
        details=json.loads(json.dumps(payload.details)),
        reviewed_by=accounts.person(user),
        reviewed_at=now,
        updated_at=now,
    )
    updated.pop("details_json", None)
    updated["recorded_by"] = recorded_by
    return updated


@router.post("/api/intelligence/data/upload", status_code=201)
async def upload_learning_data(
    file: UploadFile = File(...),
    title: str = Form(...),
    domain: Literal["engineering", "project", "local"] = Form(...),
    source_type: str = Form(...),
    jurisdiction: str = Form(""),
    origin_url: str = Form(""),
    description: str = Form(""),
    dataset_id: str | None = Form(None),
    user: dict = Depends(require_user),
) -> dict:
    title = title.strip()
    source_type = source_type.strip()
    if len(title) < 2 or len(source_type) < 2:
        raise HTTPException(
            status_code=422,
            detail="Title and source type need at least 2 characters.",
        )

    original_name = Path(file.filename or "upload").name
    suffix = Path(original_name).suffix.lower()
    allowed = {
        ".pdf", ".docx", ".txt", ".csv", ".json", ".mp4", ".mov", ".webm",
        ".mkv", ".avi", ".jpg", ".jpeg", ".png",
    }
    if suffix not in allowed:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported file format. Use: {', '.join(sorted(allowed))}",
        )

    asset_id = str(uuid4())
    destination = _data_dir() / "intelligence" / f"{asset_id}{suffix}"
    destination.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size_bytes = 0
    try:
        with destination.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size_bytes += len(chunk)
                if size_bytes > 500 * 1024 * 1024:
                    raise HTTPException(
                        status_code=413,
                        detail="Learning data exceeds the 500 MB upload limit.",
                    )
                digest.update(chunk)
                output.write(chunk)
        if size_bytes == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        sha256 = digest.hexdigest()
        now = _now()
        source_id = str(uuid4())
        new_dataset_id = dataset_id or str(uuid4())
        source = {
            "id": source_id,
            "name": title,
            "domain": domain,
            "source_type": source_type,
            "description": description.strip(),
            "jurisdiction": jurisdiction.strip(),
            "origin_url": origin_url.strip(),
            "created_by": user["id"],
            "created_at": now,
        }
        dataset = {
            "id": new_dataset_id,
            "name": title,
            "domain": domain,
            "description": description.strip(),
            "status": "draft",
            "created_by": user["id"],
            "created_at": now,
            "updated_at": now,
        }
        asset = {
            "id": asset_id,
            "dataset_id": new_dataset_id,
            "source_id": source_id,
            "asset_type": source_type,
            "filename": original_name,
            "storage_path": str(destination),
            "size_bytes": size_bytes,
            "sha256": sha256,
            "metadata_json": json.dumps(
                {
                    "content_type": file.content_type,
                    "domain": domain,
                    "jurisdiction": jurisdiction.strip(),
                }
            ),
            "created_by": user["id"],
            "created_at": now,
        }
        quality_check = {
            "id": str(uuid4()),
            "dataset_id": new_dataset_id,
            "dataset_version_id": None,
            "check_type": "upload_integrity",
            "status": "pending",
            "details_json": json.dumps(
                {"sha256": sha256, "size_bytes": size_bytes}
            ),
            "recorded_by": user["id"],
            "reviewed_by": None,
            "reviewed_at": None,
            "created_at": now,
            "updated_at": now,
        }

        with _engine().begin() as connection:
            duplicate = connection.execute(
                select(data_assets.c.id, data_assets.c.filename).where(
                    data_assets.c.sha256 == sha256
                )
            ).mappings().first()
            if duplicate:
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"This file already exists as {duplicate['filename']} "
                        f"(asset {duplicate['id']})."
                    ),
                )
            if dataset_id:
                _require_dataset(connection, dataset_id)
            else:
                connection.execute(insert(datasets).values(**dataset))
            connection.execute(insert(data_sources).values(**source))
            connection.execute(insert(data_assets).values(**asset))
            connection.execute(insert(data_quality_checks).values(**quality_check))
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        await file.close()

    return {
        "asset": {
            "id": asset_id,
            "dataset_id": new_dataset_id,
            "source_id": source_id,
            "filename": original_name,
            "size_bytes": size_bytes,
            "sha256": sha256,
            "created_by": accounts.person(user),
        },
        "quality_check": {
            "status": "pending",
            "check_type": "upload_integrity",
        },
    }


@router.get("/api/intelligence/data")
def list_intelligence_data(_: dict = Depends(require_user)) -> dict:
    with _engine().connect() as connection:
        source_rows = connection.execute(
            select(data_sources).order_by(data_sources.c.created_at.desc())
        ).mappings().all()
        dataset_rows = connection.execute(
            select(datasets).order_by(datasets.c.created_at.desc())
        ).mappings().all()
        asset_rows = connection.execute(
            select(data_assets).order_by(data_assets.c.created_at.desc())
        ).mappings().all()
        quality_rows = connection.execute(
            select(data_quality_checks).order_by(
                data_quality_checks.c.created_at.desc()
            )
        ).mappings().all()
        ids = [
            row.get("created_by") or row.get("recorded_by")
            for row in [*source_rows, *dataset_rows, *asset_rows, *quality_rows]
            if row.get("created_by") or row.get("recorded_by")
        ]
        names = accounts.people(connection, ids)

    sources = []
    for row in source_rows:
        item = dict(row)
        item["created_by"] = names.get(item["created_by"])
        sources.append(item)
    datasets_result = []
    for row in dataset_rows:
        item = dict(row)
        item["created_by"] = names.get(item["created_by"])
        datasets_result.append(item)
    assets = []
    for row in asset_rows:
        item = dict(row)
        item.pop("storage_path", None)
        item["metadata"] = json.loads(item.pop("metadata_json"))
        item["created_by"] = names.get(item["created_by"])
        assets.append(item)
    checks = []
    for row in quality_rows:
        item = dict(row)
        item["details"] = json.loads(item.pop("details_json"))
        item["recorded_by"] = names.get(item["recorded_by"])
        item["reviewed_by"] = names.get(item["reviewed_by"])
        checks.append(item)
    return {
        "sources": sources,
        "datasets": datasets_result,
        "assets": assets,
        "quality_checks": checks,
    }
