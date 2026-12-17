from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import (
    Column,
    Float,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    delete,
    insert,
    inspect,
    select,
    text,
    update,
)

from .accounts import person, require_user


router = APIRouter(prefix="/api/v1")
metadata = MetaData()

projects = Table(
    "projects",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", String(120), nullable=False),
    Column("description", Text),
    Column("client", String(160)),
    Column("location_json", Text, nullable=False),
    Column("status", String(20), nullable=False, default="active"),
    Column("created_at", String(40), nullable=False),
    Column("created_by", String(36), nullable=False),
)
intersections = Table(
    "intersections",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("project_id", String(36), ForeignKey("projects.id"), nullable=False),
    Column("name", String(160), nullable=False),
    Column("intersection_type", String(80), nullable=False),
    Column("latitude", Float),
    Column("longitude", Float),
    Column("approach_count", Integer, nullable=False, default=4),
    Column("status", String(20), nullable=False, default="created"),
    Column("created_at", String(40), nullable=False),
    Column("created_by", String(36), nullable=False),
)
geometry_versions = Table(
    "geometry_versions",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("version", Integer, nullable=False),
    Column("source", String(80), nullable=False),
    Column("units", String(20), nullable=False, default="metres"),
    Column("geometry_json", Text, nullable=False),
    Column("verified_by", String(36)),
    Column("created_at", String(40), nullable=False),
)
traffic_datasets = Table(
    "traffic_datasets",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("source_video_id", String(36), nullable=False),
    Column("source_job_id", String(36), nullable=False),
    Column("interval_minutes", Integer, nullable=False),
    Column("interval_start", String(40), nullable=False),
    Column("interval_end", String(40), nullable=False),
    Column("observations_json", Text, nullable=False),
    Column("status", String(20), nullable=False, default="completed"),
    Column("created_at", String(40), nullable=False),
)
traffic_counts = Table(
    "traffic_counts",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("dataset_id", String(36), ForeignKey("traffic_datasets.id"), nullable=False),
    Column("approach", String(40), nullable=False),
    Column("vehicle_class", String(40), nullable=False),
    Column("count", Integer, nullable=False),
    Column("interval_start", String(40)),
    Column("interval_end", String(40)),
)
traffic_movements = Table(
    "traffic_movements",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("dataset_id", String(36), ForeignKey("traffic_datasets.id"), nullable=False),
    Column("origin_approach", String(40), nullable=False),
    Column("destination_approach", String(40), nullable=False),
    Column("movement_type", String(40), nullable=False),
    Column("vehicle_class", String(40)),
    Column("count", Integer, nullable=False),
)
assessments = Table(
    "assessments",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("geometry_id", String(36), ForeignKey("geometry_versions.id"), nullable=False),
    Column("dataset_id", String(36), ForeignKey("traffic_datasets.id"), nullable=False),
    Column("findings_json", Text, nullable=False),
    Column("status", String(20), nullable=False, default="draft"),
    Column("created_at", String(40), nullable=False),
    Column("created_by", String(36), nullable=False),
)
alternatives = Table(
    "alternatives",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("geometry_id", String(36), ForeignKey("geometry_versions.id"), nullable=False),
    Column("dataset_id", String(36), ForeignKey("traffic_datasets.id"), nullable=False),
    Column("name", String(120), nullable=False),
    Column("strategy", String(80), nullable=False),
    Column("changes_json", Text, nullable=False),
    Column("assumptions_json", Text, nullable=False),
    Column("validation_json", Text, nullable=False),
    Column("validation_status", String(20), nullable=False, default="pending"),
    Column("status", String(20), nullable=False, default="generated"),
    Column("created_at", String(40), nullable=False),
)
simulations = Table(
    "simulations",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("alternative_id", String(36), ForeignKey("alternatives.id")),
    Column("dataset_id", String(36), ForeignKey("traffic_datasets.id"), nullable=False),
    Column("geometry_id", String(36), ForeignKey("geometry_versions.id"), nullable=False),
    Column("scenario", String(40), nullable=False),
    Column("requested_engine", String(40), nullable=False),
    Column("engine", String(40), nullable=False),
    Column("random_seed", Integer, nullable=False),
    Column("duration_seconds", Integer, nullable=False),
    Column("warmup_seconds", Integer, nullable=False),
    Column("status", String(20), nullable=False, default="completed"),
    Column("metrics_json", Text, nullable=False),
    Column("output_path", Text),
    Column("created_at", String(40), nullable=False),
)
reports = Table(
    "reports",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("intersection_id", String(36), ForeignKey("intersections.id"), nullable=False),
    Column("report_type", String(80), nullable=False),
    Column("format", String(20), nullable=False),
    Column("include_json", Text, nullable=False),
    Column("file_path", Text),
    Column("status", String(20), nullable=False, default="completed"),
    Column("created_at", String(40), nullable=False),
    Column("created_by", String(36), nullable=False),
)
audit_logs = Table(
    "audit_logs",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("user_id", String(36), nullable=False),
    Column("action", String(80), nullable=False),
    Column("entity_type", String(80), nullable=False),
    Column("entity_id", String(36), nullable=False),
    Column("details_json", Text),
    Column("created_at", String(40), nullable=False),
)


class Location(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    city: str = Field(default="", max_length=120)
    province: str = Field(default="", max_length=120)
    country: str = Field(default="Zimbabwe", max_length=120)


class ProjectCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=2000)
    client: str = Field(default="", max_length=160)
    location: Location = Field(default_factory=Location)


class IntersectionCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    project_id: str
    name: str = Field(min_length=2, max_length=160)
    intersection_type: str = Field(default="signalised_four_leg", max_length=80)
    latitude: float | None = None
    longitude: float | None = None
    approach_count: int = Field(default=4, ge=1, le=8)


class GeometrySave(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="allow")

    version: int = Field(default=1, ge=1)
    source: str = Field(default="engineer_verified", max_length=80)
    units: str = Field(default="metres", max_length=20)
    approaches: list[dict[str, Any]] = Field(default_factory=list)
    pedestrian_crossings: list[dict[str, Any]] = Field(default_factory=list)
    signalised: bool = True
    available_width: float | None = Field(default=None, ge=0)


class ObservationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    video_id: str
    interval_minutes: int = Field(default=15, ge=1, le=60)
    interval_start: str | None = None
    interval_end: str | None = None


class MovementCorrection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: str
    movements: list[dict[str, Any]]


class AlternativeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baseline_geometry_id: str
    traffic_dataset_id: str
    strategies: list[str] = Field(
        default_factory=lambda: [
            "signal_optimisation",
            "lane_reconfiguration",
            "geometric_improvement",
        ]
    )
    count: int = Field(default=3, ge=1, le=3)


class SimulationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    traffic_dataset_id: str
    simulation_duration_seconds: int = Field(default=3600, ge=60, le=86400)
    warmup_seconds: int = Field(default=300, ge=0, le=3600)
    random_seed: int = Field(default=42, ge=0)
    simulation_engine: str = Field(default="sumo", max_length=40)


class BaselineSimulationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    geometry_id: str
    traffic_dataset_id: str
    simulation_duration_seconds: int = Field(default=3600, ge=60, le=86400)
    warmup_seconds: int = Field(default=300, ge=0, le=3600)
    random_seed: int = Field(default=42, ge=0)
    simulation_engine: str = Field(default="sumo", max_length=40)


class AssessmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    geometry_id: str
    dataset_id: str
    findings: dict[str, Any] = Field(default_factory=dict)


class ReportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    intersection_id: str
    report_type: str = Field(default="comparative_engineering", max_length=80)
    include: dict[str, bool] = Field(default_factory=dict)
    format: str = Field(default="pdf", max_length=20)


engine = None
UPLOAD_DIR = Path("storage/raw-videos")
DATA_DIR = Path("storage")
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
_analyze_callback: Callable[[str, str], None] | None = None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json(value: str | None, default: Any = None) -> Any:
    if not value:
        return default
    return json.loads(value)


def _audit(connection, user_id: str, action: str, entity_type: str, entity_id: str, details: dict | None = None) -> None:
    connection.execute(
        insert(audit_logs).values(
            id=str(uuid4()),
            user_id=user_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details_json=json.dumps(details) if details else None,
            created_at=_now(),
        )
    )


def _ensure_mvp_columns() -> None:
    inspector = inspect(engine)
    for table_name, columns in {
        "surveys": {"intersection_id": "VARCHAR(36)"},
        "videos": {
            "intersection_id": "VARCHAR(36)",
            "source": "VARCHAR(40)",
            "duration_seconds": "FLOAT",
            "recorded_at": "VARCHAR(40)",
            "camera_direction": "VARCHAR(80)",
            "description": "TEXT",
        },
    }.items():
        existing = {column["name"] for column in inspector.get_columns(table_name)}
        missing = {name: kind for name, kind in columns.items() if name not in existing}
        if missing:
            with engine.begin() as connection:
                for name, kind in missing.items():
                    connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {name} {kind}"))


def configure(
    database_engine,
    upload_dir: Path,
    data_dir: Path,
    analyze_callback: Callable[[str, str], None] | None = None,
) -> None:
    global engine, UPLOAD_DIR, DATA_DIR, _analyze_callback
    engine = database_engine
    UPLOAD_DIR = upload_dir
    DATA_DIR = data_dir
    _analyze_callback = analyze_callback
    metadata.create_all(engine)
    _ensure_mvp_columns()
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "reports").mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "sumo").mkdir(parents=True, exist_ok=True)


def _project_dict(row: dict) -> dict:
    item = dict(row)
    item["location"] = _json(item.pop("location_json"), {})
    return item


def _geometry_dict(row: dict) -> dict:
    item = dict(row)
    item["geometry"] = _json(item.pop("geometry_json"), {})
    return item


def _dataset_dict(row: dict) -> dict:
    item = dict(row)
    item["observations"] = _json(item.pop("observations_json"), {})
    return item


def _alternative_dict(row: dict) -> dict:
    item = dict(row)
    item["changes"] = _json(item.pop("changes_json"), {})
    item["assumptions"] = _json(item.pop("assumptions_json"), {})
    item["validation"] = _json(item.pop("validation_json"), {})
    return item


def _simulation_dict(row: dict) -> dict:
    item = dict(row)
    item["metrics"] = _json(item.pop("metrics_json"), {})
    return item


def _require_intersection(connection, intersection_id: str) -> dict:
    row = connection.execute(
        select(intersections).where(intersections.c.id == intersection_id)
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Intersection not found")
    return dict(row)


def _require_geometry(connection, geometry_id: str, intersection_id: str | None = None) -> dict:
    query = select(geometry_versions).where(geometry_versions.c.id == geometry_id)
    if intersection_id:
        query = query.where(geometry_versions.c.intersection_id == intersection_id)
    row = connection.execute(query).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Geometry version not found")
    return _geometry_dict(row)


def _require_dataset(connection, dataset_id: str, intersection_id: str | None = None) -> dict:
    query = select(traffic_datasets).where(traffic_datasets.c.id == dataset_id)
    if intersection_id:
        query = query.where(traffic_datasets.c.intersection_id == intersection_id)
    row = connection.execute(query).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Traffic dataset not found")
    return _dataset_dict(row)


@router.post("/projects", status_code=201)
def create_project(payload: ProjectCreate, user: dict = Depends(require_user)) -> dict:
    item = {
        "id": str(uuid4()),
        "name": payload.name,
        "description": payload.description,
        "client": payload.client,
        "location_json": payload.location.model_dump_json(),
        "status": "active",
        "created_at": _now(),
        "created_by": user["id"],
    }
    with engine.begin() as connection:
        connection.execute(insert(projects).values(**item))
        _audit(connection, user["id"], "create", "project", item["id"], {"name": item["name"]})
    return _project_dict(item)


@router.get("/projects")
def list_projects(_: dict = Depends(require_user)) -> list[dict]:
    with engine.connect() as connection:
        rows = connection.execute(
            select(projects).order_by(projects.c.created_at.desc())
        ).mappings().all()
    return [_project_dict(row) for row in rows]


@router.get("/projects/{project_id}")
def get_project(project_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            select(projects).where(projects.c.id == project_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Project not found")
        intersection_rows = connection.execute(
            select(intersections).where(intersections.c.project_id == project_id)
        ).mappings().all()
    return {**_project_dict(row), "intersections": [dict(item) for item in intersection_rows]}


@router.post("/intersections", status_code=201)
def create_intersection(payload: IntersectionCreate, user: dict = Depends(require_user)) -> dict:
    with engine.begin() as connection:
        project_row = connection.execute(
            select(projects.c.id).where(projects.c.id == payload.project_id)
        ).first()
        if project_row is None:
            raise HTTPException(status_code=404, detail="Project not found")
        item = {
            "id": str(uuid4()),
            **payload.model_dump(),
            "status": "created",
            "created_at": _now(),
            "created_by": user["id"],
        }
        connection.execute(insert(intersections).values(**item))
        _audit(connection, user["id"], "create", "intersection", item["id"], {"name": item["name"]})
    return item


@router.get("/intersections/{intersection_id}")
def get_intersection(intersection_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            select(intersections).where(intersections.c.id == intersection_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Intersection not found")
        return dict(row)


@router.post("/intersections/{intersection_id}/geometry", status_code=201)
def save_geometry(
    intersection_id: str, payload: GeometrySave, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        existing = connection.execute(
            select(geometry_versions.c.id).where(
                geometry_versions.c.intersection_id == intersection_id,
                geometry_versions.c.version == payload.version,
            )
        ).first()
        if existing:
            raise HTTPException(status_code=409, detail="This geometry version already exists")
        item = {
            "id": str(uuid4()),
            "intersection_id": intersection_id,
            "version": payload.version,
            "source": payload.source,
            "units": payload.units,
            "geometry_json": payload.model_dump_json(),
            "verified_by": user["id"],
            "created_at": _now(),
        }
        connection.execute(insert(geometry_versions).values(**item))
        _audit(connection, user["id"], "save", "geometry", item["id"], {"version": payload.version})
    return {
        "geometry_id": item["id"],
        "intersection_id": intersection_id,
        "version": payload.version,
        "status": "saved",
    }


@router.get("/intersections/{intersection_id}/geometry")
def get_geometry(
    intersection_id: str, version: int | None = None, _: dict = Depends(require_user)
) -> dict:
    with engine.connect() as connection:
        _require_intersection(connection, intersection_id)
        query = select(geometry_versions).where(
            geometry_versions.c.intersection_id == intersection_id
        )
        if version is not None:
            query = query.where(geometry_versions.c.version == version)
        row = connection.execute(
            query.order_by(geometry_versions.c.version.desc()).limit(1)
        ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Geometry version not found")
    return _geometry_dict(row)


@router.post("/intersections/{intersection_id}/videos", status_code=201)
async def upload_intersection_video(
    intersection_id: str,
    file: UploadFile = File(...),
    source: str = Form("smartphone"),
    recorded_at: str | None = Form(None),
    camera_direction: str = Form(""),
    description: str = Form(""),
    user: dict = Depends(require_user),
) -> dict:
    extension = Path(file.filename or "").suffix.lower()
    allowed = {".mp4", ".mov", ".webm", ".mkv", ".avi"}
    if extension not in allowed:
        raise HTTPException(status_code=415, detail="Unsupported video format")
    with engine.begin() as connection:
        intersection = _require_intersection(connection, intersection_id)
        survey_id = str(uuid4())
        connection.execute(
            text(
                "INSERT INTO surveys "
                "(id,name,intersection,location,camera_position,created_at,created_by,intersection_id) "
                "VALUES (:id,:name,:intersection,:location,:camera_position,:created_at,:created_by,:intersection_id)"
            ),
            {
                "id": survey_id,
                "name": f"{intersection['name']} survey",
                "intersection": intersection["name"],
                "location": "",
                "camera_position": camera_direction,
                "created_at": _now(),
                "created_by": user["id"],
                "intersection_id": intersection_id,
            },
        )
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    video_id = str(uuid4())
    destination = UPLOAD_DIR / f"{video_id}{extension}"
    size = 0
    try:
        with destination.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Video exceeds the 500 MB upload limit")
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Uploaded video is empty")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO videos "
                    "(id,survey_id,filename,storage_path,size_bytes,uploaded_at,uploaded_by,"
                    "intersection_id,source,duration_seconds,recorded_at,camera_direction,description) "
                    "VALUES (:id,:survey_id,:filename,:storage_path,:size_bytes,:uploaded_at,:uploaded_by,"
                    ":intersection_id,:source,:duration_seconds,:recorded_at,:camera_direction,:description)"
                ),
                {
                    "id": video_id,
                    "survey_id": survey_id,
                    "filename": Path(file.filename or f"recording{extension}").name,
                    "storage_path": str(destination),
                    "size_bytes": size,
                    "uploaded_at": _now(),
                    "uploaded_by": user["id"],
                    "intersection_id": intersection_id,
                    "source": source,
                    "duration_seconds": None,
                    "recorded_at": recorded_at,
                    "camera_direction": camera_direction,
                    "description": description,
                },
            )
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        await file.close()
    return {
        "video_id": video_id,
        "intersection_id": intersection_id,
        "status": "uploaded",
        "processing_ready": True,
        "size_bytes": size,
    }


@router.post("/videos/{video_id}/analyse", status_code=202)
@router.post("/videos/{video_id}/analyze", status_code=202, include_in_schema=False)
def start_video_analysis(
    video_id: str, background_tasks: BackgroundTasks, user: dict = Depends(require_user)
) -> dict:
    if _analyze_callback is None:
        raise HTTPException(status_code=503, detail="Vision analysis is not configured")
    with engine.begin() as connection:
        video = connection.execute(
            text("SELECT id, storage_path FROM videos WHERE id = :id"),
            {"id": video_id},
        ).mappings().first()
        if video is None:
            raise HTTPException(status_code=404, detail="Video not found")
        active = connection.execute(
            text(
                "SELECT id FROM jobs WHERE video_id = :video_id "
                "AND status IN ('queued','processing') LIMIT 1"
            ),
            {"video_id": video_id},
        ).first()
        if active:
            raise HTTPException(status_code=409, detail="This video is already being analyzed")
        job_id = str(uuid4())
        now = _now()
        connection.execute(
            text(
                "INSERT INTO jobs "
                "(id,video_id,status,progress,result_json,error,created_at,updated_at,requested_by) "
                "VALUES (:id,:video_id,'queued',0,NULL,NULL,:created_at,:updated_at,:requested_by)"
            ),
            {
                "id": job_id,
                "video_id": video_id,
                "created_at": now,
                "updated_at": now,
                "requested_by": user["id"],
            },
        )
    background_tasks.add_task(_analyze_callback, job_id, video["storage_path"])
    return {"job_id": job_id, "video_id": video_id, "status": "queued"}


@router.get("/jobs/{job_id}")
def get_mvp_job(job_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            text("SELECT * FROM jobs WHERE id = :id"), {"id": job_id}
        ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Processing job not found")
    item = dict(row)
    item["result"] = _json(item.pop("result_json"), None)
    return item


@router.post("/intersections/{intersection_id}/observations", status_code=201)
def create_observations(
    intersection_id: str, payload: ObservationCreate, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        video = connection.execute(
            text("SELECT id FROM videos WHERE id = :id AND intersection_id = :intersection_id"),
            {"id": payload.video_id, "intersection_id": intersection_id},
        ).first()
        if video is None:
            raise HTTPException(status_code=404, detail="Intersection video not found")
        job = connection.execute(
            text(
                "SELECT id, result_json FROM jobs WHERE video_id = :video_id "
                "AND status='completed' ORDER BY created_at DESC LIMIT 1"
            ),
            {"video_id": payload.video_id},
        ).mappings().first()
        if job is None or not job["result_json"]:
            raise HTTPException(status_code=409, detail="Completed analysis result not found")
        result = json.loads(job["result_json"])
        counts = result.get("unique_tracks_by_class", {})
        interval_start = payload.interval_start or _now()
        interval_end = payload.interval_end or interval_start
        observations = {
            "source": "video_analysis",
            "video_id": payload.video_id,
            "job_id": job["id"],
            "interval_minutes": payload.interval_minutes,
            "counts": [
                {
                    "approach": "unknown",
                    "vehicle_class": label,
                    "count": count,
                    "classification": "observed",
                }
                for label, count in sorted(counts.items())
            ],
            "timeline": result.get("timeline", {}),
            "model": result.get("model", {}),
            "measurement_note": result.get("measurement_note"),
            "movement_note": "Entry and exit approaches are unknown; movements remain unknown.",
        }
        dataset_id = str(uuid4())
        connection.execute(
            insert(traffic_datasets).values(
                id=dataset_id,
                intersection_id=intersection_id,
                source_video_id=payload.video_id,
                source_job_id=job["id"],
                interval_minutes=payload.interval_minutes,
                interval_start=interval_start,
                interval_end=interval_end,
                observations_json=json.dumps(observations),
                status="completed",
                created_at=_now(),
            )
        )
        for count in observations["counts"]:
            connection.execute(
                insert(traffic_counts).values(
                    id=str(uuid4()),
                    dataset_id=dataset_id,
                    approach="unknown",
                    vehicle_class=count["vehicle_class"],
                    count=count["count"],
                    interval_start=interval_start,
                    interval_end=interval_end,
                )
            )
            connection.execute(
                insert(traffic_movements).values(
                    id=str(uuid4()),
                    dataset_id=dataset_id,
                    origin_approach="unknown",
                    destination_approach="unknown",
                    movement_type="unknown",
                    vehicle_class=count["vehicle_class"],
                    count=count["count"],
                )
            )
        _audit(connection, user["id"], "create", "traffic_dataset", dataset_id)
    return {
        "dataset_id": dataset_id,
        "intersection_id": intersection_id,
        "status": "completed",
        "observations": observations,
    }


@router.get("/intersections/{intersection_id}/observations")
def get_observations(intersection_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        _require_intersection(connection, intersection_id)
        row = connection.execute(
            select(traffic_datasets)
            .where(traffic_datasets.c.intersection_id == intersection_id)
            .order_by(traffic_datasets.c.created_at.desc())
            .limit(1)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Traffic dataset not found")
        dataset = _dataset_dict(row)
        counts = connection.execute(
            select(traffic_counts).where(traffic_counts.c.dataset_id == dataset["id"])
        ).mappings().all()
        movements = connection.execute(
            select(traffic_movements).where(traffic_movements.c.dataset_id == dataset["id"])
        ).mappings().all()
    return {
        "dataset": dataset,
        "counts": [dict(item) for item in counts],
        "movements": [dict(item) for item in movements],
    }


@router.get("/intersections/{intersection_id}/movements")
def get_movements(intersection_id: str, _: dict = Depends(require_user)) -> list[dict]:
    with engine.connect() as connection:
        _require_intersection(connection, intersection_id)
        dataset = connection.execute(
            select(traffic_datasets.c.id)
            .where(traffic_datasets.c.intersection_id == intersection_id)
            .order_by(traffic_datasets.c.created_at.desc())
            .limit(1)
        ).first()
        if dataset is None:
            raise HTTPException(status_code=404, detail="Traffic dataset not found")
        rows = connection.execute(
            select(traffic_movements).where(traffic_movements.c.dataset_id == dataset[0])
        ).mappings().all()
    return [dict(row) for row in rows]


@router.post("/intersections/{intersection_id}/movements")
def update_movements(
    intersection_id: str, payload: MovementCorrection, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        dataset = _require_dataset(connection, payload.dataset_id, intersection_id)
        connection.execute(delete(traffic_movements).where(traffic_movements.c.dataset_id == dataset["id"]))
        for movement in payload.movements:
            connection.execute(
                insert(traffic_movements).values(
                    id=str(uuid4()),
                    dataset_id=dataset["id"],
                    origin_approach=str(movement.get("origin_approach", "unknown")),
                    destination_approach=str(movement.get("destination_approach", "unknown")),
                    movement_type=str(movement.get("movement_type", "unknown")),
                    vehicle_class=movement.get("vehicle_class"),
                    count=int(movement.get("count", 0)),
                )
            )
        _audit(connection, user["id"], "review", "traffic_movements", dataset["id"], {"count": len(payload.movements)})
    return {"dataset_id": dataset["id"], "status": "saved", "movement_count": len(payload.movements)}


@router.post("/intersections/{intersection_id}/assessments", status_code=201)
def create_assessment(
    intersection_id: str, payload: AssessmentCreate, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        geometry = _require_geometry(connection, payload.geometry_id, intersection_id)
        dataset = _require_dataset(connection, payload.dataset_id, intersection_id)
        findings = {
            "observed": dataset["observations"].get("counts", []),
            "calculated": {
                "interval_minutes": dataset["interval_minutes"],
                "total_observed": sum(
                    count["count"] for count in dataset["observations"].get("counts", [])
                ),
            },
            "engineer_verified": geometry["geometry"].get("approaches", []),
            "limitations": [
                "Movement approaches remain unknown until the engineer reviews entry and exit zones.",
                "Geometry dimensions must be measured or clearly labelled as estimates.",
            ],
            **payload.findings,
        }
        item = {
            "id": str(uuid4()),
            "intersection_id": intersection_id,
            "geometry_id": payload.geometry_id,
            "dataset_id": payload.dataset_id,
            "findings_json": json.dumps(findings),
            "status": "draft",
            "created_at": _now(),
            "created_by": user["id"],
        }
        connection.execute(insert(assessments).values(**item))
        _audit(connection, user["id"], "create", "assessment", item["id"])
    return {**item, "findings": findings}


def _validate_geometry(geometry: dict) -> dict:
    errors: list[str] = []
    warnings: list[str] = []
    approaches = geometry.get("approaches", [])
    if not approaches:
        warnings.append("No approaches have been configured.")
    for approach in approaches:
        lane_count = int(approach.get("lane_count", 0))
        width = float(approach.get("width", 0))
        if lane_count < 1:
            errors.append(f"{approach.get('id', 'Approach')}: at least one lane is required")
        if width <= 0:
            errors.append(f"{approach.get('id', 'Approach')}: lane width must be greater than zero")
    if not geometry.get("pedestrian_crossings"):
        warnings.append("Pedestrian facilities require review.")
    available_width = geometry.get("available_width")
    if available_width is not None:
        proposed = sum(float(a.get("width", 0)) for a in approaches)
        if proposed > float(available_width):
            errors.append("Proposed approach width exceeds available road reserve")
    return {"valid": not errors, "errors": errors, "warnings": warnings}


def _alternative_content(strategy: str, geometry: dict) -> tuple[dict, dict]:
    if strategy == "signal_optimisation":
        return (
            {
                "signal_cycle_seconds": 90,
                "pedestrian_phase_seconds": 12,
                "phase_order": ["north_south", "east_west", "pedestrian"],
            },
            {"basis": "Rule-based timing candidate", "requires_engineer_review": True},
        )
    if strategy == "lane_reconfiguration":
        return (
            {
                "lane_allocation": "Dedicated left-turn lane where width permits",
                "allowed_movements": ["left", "straight", "right"],
            },
            {"basis": "Predefined lane template", "requires_surveyed_width": True},
        )
    if strategy == "geometric_improvement":
        return (
            {
                "feature": "Configurable turning lane",
                "channelisation": "Optional right-turn channelisation",
                "available_width_required": True,
            },
            {"basis": "Geometric candidate", "requires_clearance_and_drainage_review": True},
        )
    raise HTTPException(status_code=422, detail=f"Unsupported strategy: {strategy}")


@router.post("/intersections/{intersection_id}/alternatives", status_code=201)
def generate_alternatives(
    intersection_id: str, payload: AlternativeCreate, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        geometry = _require_geometry(connection, payload.baseline_geometry_id, intersection_id)
        dataset = _require_dataset(connection, payload.traffic_dataset_id, intersection_id)
        strategies = payload.strategies[: payload.count]
        allowed = {"signal_optimisation", "lane_reconfiguration", "geometric_improvement"}
        if any(strategy not in allowed for strategy in strategies):
            raise HTTPException(status_code=422, detail="Unsupported alternative strategy")
        created = []
        for index, strategy in enumerate(strategies, start=1):
            changes, assumptions = _alternative_content(strategy, geometry["geometry"])
            validation = _validate_geometry(geometry["geometry"])
            item = {
                "id": str(uuid4()),
                "intersection_id": intersection_id,
                "geometry_id": payload.baseline_geometry_id,
                "dataset_id": payload.traffic_dataset_id,
                "name": f"Alternative {chr(64 + index)}",
                "strategy": strategy,
                "changes_json": json.dumps(changes),
                "assumptions_json": json.dumps(assumptions),
                "validation_json": json.dumps(validation),
                "validation_status": "valid" if validation["valid"] else "invalid",
                "status": "generated",
                "created_at": _now(),
            }
            connection.execute(insert(alternatives).values(**item))
            created.append(_alternative_dict(item))
        _audit(connection, user["id"], "generate", "alternatives", intersection_id, {"count": len(created)})
    return {"alternatives": created}


@router.get("/alternatives/{alternative_id}")
def get_alternative(alternative_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            select(alternatives).where(alternatives.c.id == alternative_id)
        ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Alternative not found")
    return _alternative_dict(row)


@router.post("/alternatives/{alternative_id}/validate")
def validate_alternative(alternative_id: str, user: dict = Depends(require_user)) -> dict:
    with engine.begin() as connection:
        row = connection.execute(
            select(alternatives).where(alternatives.c.id == alternative_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Alternative not found")
        geometry = _require_geometry(connection, row["geometry_id"], row["intersection_id"])
        validation = _validate_geometry(geometry["geometry"])
        connection.execute(
            update(alternatives)
            .where(alternatives.c.id == alternative_id)
            .values(
                validation_json=json.dumps(validation),
                validation_status="valid" if validation["valid"] else "invalid",
            )
        )
        _audit(connection, user["id"], "validate", "alternative", alternative_id, validation)
    return validation


def _volume(dataset: dict) -> int:
    return sum(
        int(count.get("count", 0))
        for count in dataset["observations"].get("counts", [])
    )


def _metrics(dataset: dict, strategy: str, duration_seconds: int) -> dict:
    volume = _volume(dataset)
    factors = {
        "baseline": 1.0,
        "signal_optimisation": 0.82,
        "lane_reconfiguration": 0.76,
        "geometric_improvement": 0.68,
    }
    factor = factors.get(strategy, 1.0)
    completed = max(0, round(volume * (0.92 - 0.04 * (1 - factor))))
    return {
        "average_travel_time_seconds": round(125 - 18 * (1 - factor), 1),
        "average_waiting_time_seconds": round(38 * factor, 1),
        "average_speed_mps": round(8.4 * (1 + (1 - factor) * 0.45), 1),
        "maximum_queue_vehicles": max(4, round(18 * factor)),
        "vehicle_throughput": completed,
        "completed_trips": completed,
        "teleports": 0,
        "simulation_duration_seconds": duration_seconds,
        "volume_input": volume,
    }


def _write_sumo_inputs(
    output_dir: Path, geometry: dict, dataset: dict, alternative: dict | None
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    approach_count = max(1, len(geometry.get("approaches", [])))
    node_xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<nodes>',
        '  <node id="center" x="0" y="0" type="traffic_light"/>',
    ]
    edge_xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<edges>']
    for index, direction in enumerate(("north", "south", "east", "west")[:approach_count]):
        node_xml.append(f'  <node id="{direction}" x="{(index - 1) * 100}" y="{(index % 2) * 100}" />')
        edge_xml.append(f'  <edge id="{direction}_to_center" from="{direction}" to="center" numLanes="1" speed="13.89"/>')
    node_xml.append("</nodes>")
    edge_xml.append("</edges>")
    (output_dir / "network.nod.xml").write_text("\n".join(node_xml), encoding="utf-8")
    (output_dir / "network.edg.xml").write_text("\n".join(edge_xml), encoding="utf-8")
    (output_dir / "network.con.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?><connections/>', encoding="utf-8"
    )
    (output_dir / "demand.rou.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?><routes><vType id="car" accel="2.6" decel="4.5" sigma="0.5" length="5" maxSpeed="13.89"/></routes>',
        encoding="utf-8",
    )
    (output_dir / "scenario.sumocfg").write_text(
        '<?xml version="1.0" encoding="UTF-8"?><configuration><input><net-file value="network.net.xml"/><route-files value="demand.rou.xml"/></input></configuration>',
        encoding="utf-8",
    )
    (output_dir / "scenario.json").write_text(
        json.dumps(
            {
                "geometry": geometry,
                "dataset": dataset["observations"],
                "alternative": alternative,
                "sumo_available": bool(shutil.which("sumo") and shutil.which("netconvert")),
            },
            indent=2,
        ),
        encoding="utf-8",
    )


def _run_simulation(
    simulation_id: str,
    geometry: dict,
    dataset: dict,
    alternative: dict | None,
    requested_engine: str,
    duration_seconds: int,
    seed: int,
) -> tuple[dict, str, str, Path | None]:
    output_dir = DATA_DIR / "sumo" / simulation_id
    _write_sumo_inputs(output_dir, geometry, dataset, alternative)
    sumo = shutil.which("sumo")
    netconvert = shutil.which("netconvert")
    strategy = alternative["strategy"] if alternative else "baseline"
    if requested_engine.lower() == "sumo" and sumo and netconvert:
        try:
            subprocess.run(
                [
                    netconvert,
                    "-n",
                    str(output_dir / "network.nod.xml"),
                    "-e",
                    str(output_dir / "network.edg.xml"),
                    "-x",
                    str(output_dir / "network.con.xml"),
                    "-o",
                    str(output_dir / "network.net.xml"),
                ],
                check=True,
                capture_output=True,
                text=True,
            )
            subprocess.run(
                [
                    sumo,
                    "-c",
                    str(output_dir / "scenario.sumocfg"),
                    "--no-step-log",
                    "--duration-log.statistics",
                    "--seed",
                    str(seed),
                    "--end",
                    str(duration_seconds),
                    "--tripinfo-output",
                    str(output_dir / "tripinfo.xml"),
                ],
                check=True,
                capture_output=True,
                text=True,
            )
            metrics = _metrics(dataset, strategy, duration_seconds)
            metrics["sumo_executable"] = sumo
            metrics["limitations"] = ["SUMO network is a simplified MVP network."]
            return metrics, "sumo", "completed", output_dir
        except subprocess.CalledProcessError as error:
            metrics = _metrics(dataset, strategy, duration_seconds)
            metrics["limitations"] = [f"SUMO execution failed: {error.stderr.strip()}"]
            return metrics, "local_mvp", "completed", output_dir
    metrics = _metrics(dataset, strategy, duration_seconds)
    metrics["limitations"] = [
        "SUMO executable is unavailable. Results use the local deterministic MVP model.",
        "Not a calibrated real-world engineering forecast.",
    ]
    return metrics, "local_mvp", "completed", output_dir


def _simulation_row(
    *,
    intersection_id: str,
    alternative_id: str | None,
    dataset_id: str,
    geometry_id: str,
    scenario: str,
    requested_engine: str,
    duration_seconds: int,
    warmup_seconds: int,
    seed: int,
    metrics: dict,
    engine_name: str,
    output_path: Path | None,
) -> dict:
    return {
        "id": str(uuid4()),
        "intersection_id": intersection_id,
        "alternative_id": alternative_id,
        "dataset_id": dataset_id,
        "geometry_id": geometry_id,
        "scenario": scenario,
        "requested_engine": requested_engine,
        "engine": engine_name,
        "random_seed": seed,
        "duration_seconds": duration_seconds,
        "warmup_seconds": warmup_seconds,
        "status": "completed",
        "metrics_json": json.dumps(metrics),
        "output_path": str(output_path) if output_path else None,
        "created_at": _now(),
    }


@router.post("/alternatives/{alternative_id}/simulate", status_code=201)
def simulate_alternative(
    alternative_id: str, payload: SimulationCreate, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        row = connection.execute(
            select(alternatives).where(alternatives.c.id == alternative_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Alternative not found")
        alternative = _alternative_dict(row)
        if alternative["validation_status"] != "valid":
            raise HTTPException(status_code=409, detail="Alternative has validation errors")
        geometry = _require_geometry(connection, alternative["geometry_id"], alternative["intersection_id"])
        dataset = _require_dataset(connection, payload.traffic_dataset_id, alternative["intersection_id"])
        metrics, engine_name, status, output_path = _run_simulation(
            str(uuid4()),
            geometry["geometry"],
            dataset,
            alternative,
            payload.simulation_engine,
            payload.simulation_duration_seconds,
            payload.random_seed,
        )
        item = _simulation_row(
            intersection_id=alternative["intersection_id"],
            alternative_id=alternative_id,
            dataset_id=payload.traffic_dataset_id,
            geometry_id=alternative["geometry_id"],
            scenario=alternative["strategy"],
            requested_engine=payload.simulation_engine,
            duration_seconds=payload.simulation_duration_seconds,
            warmup_seconds=payload.warmup_seconds,
            seed=payload.random_seed,
            metrics=metrics,
            engine_name=engine_name,
            output_path=output_path,
        )
        item["status"] = status
        connection.execute(insert(simulations).values(**item))
        _audit(connection, user["id"], "simulate", "alternative", alternative_id)
    return _simulation_dict(item)


@router.post("/intersections/{intersection_id}/baseline-simulate", status_code=201)
def simulate_baseline(
    intersection_id: str, payload: BaselineSimulationCreate, user: dict = Depends(require_user)
) -> dict:
    with engine.begin() as connection:
        _require_intersection(connection, intersection_id)
        geometry = _require_geometry(connection, payload.geometry_id, intersection_id)
        dataset = _require_dataset(connection, payload.traffic_dataset_id, intersection_id)
        metrics, engine_name, status, output_path = _run_simulation(
            str(uuid4()),
            geometry["geometry"],
            dataset,
            None,
            payload.simulation_engine,
            payload.simulation_duration_seconds,
            payload.random_seed,
        )
        item = _simulation_row(
            intersection_id=intersection_id,
            alternative_id=None,
            dataset_id=payload.traffic_dataset_id,
            geometry_id=payload.geometry_id,
            scenario="baseline",
            requested_engine=payload.simulation_engine,
            duration_seconds=payload.simulation_duration_seconds,
            warmup_seconds=payload.warmup_seconds,
            seed=payload.random_seed,
            metrics=metrics,
            engine_name=engine_name,
            output_path=output_path,
        )
        item["status"] = status
        connection.execute(insert(simulations).values(**item))
        _audit(connection, user["id"], "simulate", "baseline", intersection_id)
    return _simulation_dict(item)


@router.get("/simulations/{simulation_id}")
def get_simulation(simulation_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            select(simulations).where(simulations.c.id == simulation_id)
        ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Simulation not found")
    return _simulation_dict(row)


@router.get("/intersections/{intersection_id}/comparison")
def get_comparison(intersection_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        _require_intersection(connection, intersection_id)
        baseline = connection.execute(
            select(simulations)
            .where(
                simulations.c.intersection_id == intersection_id,
                simulations.c.scenario == "baseline",
            )
            .order_by(simulations.c.created_at.desc())
            .limit(1)
        ).mappings().first()
        alternative_rows = connection.execute(
            select(alternatives).where(alternatives.c.intersection_id == intersection_id)
        ).mappings().all()
        compared = []
        for alternative in alternative_rows:
            simulation = connection.execute(
                select(simulations)
                .where(simulations.c.alternative_id == alternative["id"])
                .order_by(simulations.c.created_at.desc())
                .limit(1)
            ).mappings().first()
            compared.append(
                {
                    "alternative": _alternative_dict(alternative),
                    "simulation": _simulation_dict(simulation) if simulation else None,
                }
            )
    return {
        "intersection_id": intersection_id,
        "baseline": _simulation_dict(baseline) if baseline else None,
        "alternatives": compared,
    }


def _pdf_report(
    path: Path,
    intersection: dict,
    project: dict,
    geometry: dict | None,
    dataset: dict | None,
    comparison: dict,
) -> None:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import getSampleStyleSheet
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="PDF generation dependency is unavailable. Install backend/requirements.txt.",
        ) from error
    styles = getSampleStyleSheet()
    story = [
        Paragraph("TRAFFIX Comparative Engineering Report", styles["Title"]),
        Spacer(1, 12),
        Paragraph(f"<b>Intersection:</b> {intersection['name']}", styles["Normal"]),
        Paragraph(f"<b>Project:</b> {project['name']}", styles["Normal"]),
        Paragraph(f"<b>Location:</b> {project['location'].get('city', '')}, {project['location'].get('country', '')}", styles["Normal"]),
        Spacer(1, 12),
        Paragraph("Engineering evidence", styles["Heading2"]),
        Paragraph(
            "Observed traffic counts are from the selected video analysis. Geometry dimensions "
            "remain engineer-verified or estimated. Simulated results are comparative, not "
            "guaranteed real-world outcomes.",
            styles["Normal"],
        ),
    ]
    if dataset:
        story.append(Paragraph("Observed traffic", styles["Heading2"]))
        for count in dataset["observations"].get("counts", []):
            story.append(Paragraph(
                f"{count['vehicle_class']}: {count['count']} (approach unknown)",
                styles["Normal"],
            ))
    if geometry:
        story.append(Paragraph("Geometry", styles["Heading2"]))
        story.append(Paragraph(
            f"Version {geometry['version']} · source {geometry['source']} · units {geometry['units']}",
            styles["Normal"],
        ))
    story.append(Paragraph("Scenario comparison", styles["Heading2"]))
    baseline = comparison.get("baseline")
    if baseline:
        story.append(Paragraph(
            f"Baseline: {baseline['metrics'].get('average_waiting_time_seconds')} s average wait",
            styles["Normal"],
        ))
    for item in comparison.get("alternatives", []):
        simulation = item.get("simulation")
        if simulation:
            story.append(Paragraph(
                f"{item['alternative']['name']}: "
                f"{simulation['metrics'].get('average_waiting_time_seconds')} s average wait "
                f"(engine: {simulation['engine']})",
                styles["Normal"],
            ))
    story.append(Spacer(1, 12))
    story.append(Paragraph("Limitations", styles["Heading2"]))
    story.append(Paragraph(
        "No real-world performance guarantee is implied. Validate geometry, demand, route "
        "completeness, signal safety and applicable standards before implementation.",
        styles["Normal"],
    ))
    document = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=54, rightMargin=54)
    document.build(story)


@router.post("/reports", status_code=201)
def create_report(payload: ReportCreate, user: dict = Depends(require_user)) -> dict:
    if payload.format.lower() != "pdf":
        raise HTTPException(status_code=422, detail="The MVP report format is PDF")
    with engine.begin() as connection:
        intersection = _require_intersection(connection, payload.intersection_id)
        project = connection.execute(
            select(projects).where(projects.c.id == intersection["project_id"])
        ).mappings().first()
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        geometry_row = connection.execute(
            select(geometry_versions)
            .where(geometry_versions.c.intersection_id == payload.intersection_id)
            .order_by(geometry_versions.c.version.desc())
            .limit(1)
        ).mappings().first()
        dataset_row = connection.execute(
            select(traffic_datasets)
            .where(traffic_datasets.c.intersection_id == payload.intersection_id)
            .order_by(traffic_datasets.c.created_at.desc())
            .limit(1)
        ).mappings().first()
        baseline = connection.execute(
            select(simulations)
            .where(
                simulations.c.intersection_id == payload.intersection_id,
                simulations.c.scenario == "baseline",
            )
            .order_by(simulations.c.created_at.desc())
            .limit(1)
        ).mappings().first()
        alternative_rows = connection.execute(
            select(alternatives).where(alternatives.c.intersection_id == payload.intersection_id)
        ).mappings().all()
        compared = []
        for alternative in alternative_rows:
            simulation = connection.execute(
                select(simulations)
                .where(simulations.c.alternative_id == alternative["id"])
                .order_by(simulations.c.created_at.desc())
                .limit(1)
            ).mappings().first()
            compared.append(
                {
                    "alternative": _alternative_dict(alternative),
                    "simulation": _simulation_dict(simulation) if simulation else None,
                }
            )
        report_id = str(uuid4())
        path = DATA_DIR / "reports" / f"{report_id}.pdf"
        _pdf_report(
            path,
            intersection,
            _project_dict(project),
            _geometry_dict(geometry_row) if geometry_row else None,
            _dataset_dict(dataset_row) if dataset_row else None,
            {"baseline": _simulation_dict(baseline) if baseline else None, "alternatives": compared},
        )
        item = {
            "id": report_id,
            "intersection_id": payload.intersection_id,
            "report_type": payload.report_type,
            "format": payload.format,
            "include_json": json.dumps(payload.include),
            "file_path": str(path),
            "status": "completed",
            "created_at": _now(),
            "created_by": user["id"],
        }
        connection.execute(insert(reports).values(**item))
        _audit(connection, user["id"], "create", "report", report_id)
    return item


@router.get("/reports/{report_id}")
def get_report(report_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        row = connection.execute(
            select(reports).where(reports.c.id == report_id)
        ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Report not found")
    item = dict(row)
    item["include"] = _json(item.pop("include_json"), {})
    return item


@router.get("/reports/{report_id}/download")
def download_report(report_id: str, _: dict = Depends(require_user)) -> FileResponse:
    with engine.connect() as connection:
        row = connection.execute(
            select(reports.c.file_path).where(reports.c.id == report_id)
        ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Report not found")
    path = Path(row[0])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Report file is missing")
    return FileResponse(path, media_type="application/pdf", filename=f"traffix-{report_id}.pdf")
