from contextlib import asynccontextmanager
import importlib.util
import logging
import json
import os
import time
from pathlib import Path
from datetime import datetime, timezone
from typing import AsyncIterator
from uuid import uuid4

from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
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
    create_engine,
    delete,
    insert,
    inspect,
    select,
    text,
    update,
)
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.engine import make_url

from . import accounts, mvp, intelligence, knowledge
from .accounts import people, require_user

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[2]
IS_VERCEL = bool(os.getenv("VERCEL"))
database_url = (
    os.getenv("DATABASE_URL")
    or os.getenv("POSTGRES_URL")
    or os.getenv("POSTGRES_PRISMA_URL")
    or "sqlite:///./storage/traffix.db"
)
if database_url.startswith("postgres://"):
    database_url = database_url.replace("postgres://", "postgresql+psycopg://", 1)
elif database_url.startswith("postgresql://"):
    database_url = database_url.replace("postgresql://", "postgresql+psycopg://", 1)
database_config = make_url(database_url)
PERSISTENT_DATABASE_CONFIGURED = (
    not IS_VERCEL or database_config.get_backend_name() == "postgresql"
)
connect_args = {}

if database_config.get_backend_name() == "sqlite":
    connect_args["check_same_thread"] = False
    if database_config.database not in (None, "", ":memory:"):
        database_path = Path(database_config.database)
        database_path.parent.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    database_url,
    pool_pre_ping=True,
    connect_args=connect_args,
)

DATA_DIR = Path(
    os.environ.get(
        "TRAFFIX_DATA_DIR",
        "/tmp/traffix" if os.environ.get("VERCEL") else ROOT / "storage",
    )
).resolve()
UPLOAD_DIR = DATA_DIR / "raw-videos"
# Per-frame boxes of counted road users, one JSON file per analysis job.
DETECTIONS_DIR = DATA_DIR / "detections"
MODEL_DIR = DATA_DIR / "models"
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".webm", ".mkv", ".avi"}
MODEL_EXTENSIONS = {".pt", ".onnx", ".engine", ".torchscript"}
VIDEO_MEDIA_TYPES = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
}

# Road-user classes worth counting. Names match COCO-trained YOLO models; a
# custom model whose class names are not in this set has all its classes counted.
TRAFFIC_LABELS = {
    "person",
    "bicycle",
    "car",
    "motorcycle",
    "bus",
    "truck",
    "minibus",
    "kombi",
    "van",
    "taxi",
}
ACTIVE_JOB_STATES = ("queued", "processing")


def _env_float(name: str, default: float, low: float, high: float) -> float:
    try:
        value = float(os.environ.get(name, default))
    except ValueError:
        return default
    return min(high, max(low, value))


def _env_int(name: str, default: int, low: int, high: int) -> int:
    return int(_env_float(name, default, low, high))


metadata = MetaData()
surveys = Table(
    "surveys",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", String(120), nullable=False),
    Column("intersection", String(160), nullable=False),
    Column("location", String(200), nullable=False, default=""),
    Column("camera_position", String(120), nullable=False, default=""),
    Column("created_at", String(40), nullable=False),
    Column("created_by", String(36)),
    Column("intersection_id", String(36)),
)
videos = Table(
    "videos",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("survey_id", String(36), ForeignKey("surveys.id"), nullable=False),
    Column("filename", String(255), nullable=False),
    Column("storage_path", Text, nullable=False),
    Column("size_bytes", Integer, nullable=False),
    Column("uploaded_at", String(40), nullable=False),
    Column("uploaded_by", String(36)),
    Column("intersection_id", String(36)),
    Column("source", String(40)),
    Column("duration_seconds", Float),
    Column("recorded_at", String(40)),
    Column("camera_direction", String(80)),
    Column("description", Text),
)
jobs = Table(
    "jobs",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("video_id", String(36), ForeignKey("videos.id"), nullable=False),
    Column("status", String(20), nullable=False),
    Column("progress", Float),
    Column("result_json", Text),
    Column("error", Text),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("requested_by", String(36)),
)


class SurveyCreate(BaseModel):
    # Trim before length checks so blank ("   ") names are rejected.
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    name: str = Field(min_length=2, max_length=120)
    intersection: str = Field(min_length=2, max_length=160)
    location: str = Field(default="", max_length=200)
    camera_position: str = Field(default="", max_length=120)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _job_dict(row: dict) -> dict:
    result = dict(row)
    result["result"] = json.loads(result.pop("result_json") or "null")
    return result


# Columns added after the first release. create_all() never alters existing
# tables, so older databases get them here. Old rows keep NULL ("Unassigned").
LATER_COLUMNS = {
    "jobs": {"progress": "FLOAT", "requested_by": "VARCHAR(36)"},
    "surveys": {"created_by": "VARCHAR(36)", "intersection_id": "VARCHAR(36)"},
    "videos": {
        "uploaded_by": "VARCHAR(36)",
        "intersection_id": "VARCHAR(36)",
        "source": "VARCHAR(40)",
        "duration_seconds": "FLOAT",
        "recorded_at": "VARCHAR(40)",
        "camera_direction": "VARCHAR(80)",
        "description": "TEXT",
    },
}


def _migrate_schema() -> None:
    """Add columns introduced after the first release to existing databases."""
    inspector = inspect(engine)
    for table_name, columns in LATER_COLUMNS.items():
        existing = {column["name"] for column in inspector.get_columns(table_name)}
        missing = {name: kind for name, kind in columns.items() if name not in existing}
        if missing:
            with engine.begin() as connection:
                for name, kind in missing.items():
                    connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {name} {kind}"))


def _fail_interrupted_jobs() -> None:
    """Jobs run in-process, so any still active at startup were interrupted."""
    with engine.begin() as connection:
        connection.execute(
            update(jobs)
            .where(jobs.c.status.in_(ACTIVE_JOB_STATES))
            .values(
                status="failed",
                error="Analysis was interrupted because the API restarted. Run it again.",
                updated_at=_now(),
            )
        )


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    if IS_VERCEL and not PERSISTENT_DATABASE_CONFIGURED:
        logger.error(
            "Persistent PostgreSQL is not configured. Set DATABASE_URL in Vercel."
        )
        yield
        return
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    metadata.create_all(engine)
    _migrate_schema()
    accounts.configure(engine)
    intelligence.configure(engine, DATA_DIR)
    knowledge.configure(engine)
    _fail_interrupted_jobs()
    mvp.configure(engine, UPLOAD_DIR, DATA_DIR, _analyze_video)
    yield


app = FastAPI(title="TRAFFIX API", version="0.4.0", lifespan=lifespan)
app.include_router(accounts.router)
app.include_router(mvp.router)
app.include_router(intelligence.router)
app.include_router(knowledge.router)


@app.middleware("http")
async def require_persistent_database(request: Request, call_next):
    if (
        IS_VERCEL
        and not PERSISTENT_DATABASE_CONFIGURED
        and request.url.path.startswith("/api/")
        and request.url.path not in {"/api/health", "/api/ready"}
    ):
        return JSONResponse(
            status_code=503,
            content={
                "detail": (
                    "TRAFFIX API requires a persistent PostgreSQL database. "
                    "Set DATABASE_URL in the Vercel project settings."
                )
            },
        )
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def readable_validation_errors(_: Request, error: RequestValidationError) -> JSONResponse:
    """Keep FastAPI's error shape but make each message readable on its own."""
    details = []
    for item in error.errors():
        message = str(item.get("msg", "Invalid value")).removeprefix("Value error, ")
        field = item.get("loc", ["", ""])[-1]
        if item.get("type") == "extra_forbidden":
            message = f"Unknown field '{field}'."
            if field in ("name", "full_name", "fullname", "fullName"):
                message += " Send first_names and surname as separate fields."
        elif item.get("type") == "missing":
            message = f"{str(field).replace('_', ' ').capitalize()} is required."
        details.append({"loc": item.get("loc"), "msg": message, "type": item.get("type")})
    return JSONResponse(status_code=422, content={"detail": details})


@app.get("/api/health")
def health() -> dict[str, str]:
    if IS_VERCEL and not PERSISTENT_DATABASE_CONFIGURED:
        return {"status": "degraded", "database": "not_configured"}
    return {"status": "ok"}


@app.get("/api/ready")
def readiness() -> dict[str, str]:
    if IS_VERCEL and not PERSISTENT_DATABASE_CONFIGURED:
        raise HTTPException(
            status_code=503,
            detail="Persistent PostgreSQL is not configured. Set DATABASE_URL in Vercel.",
        )
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError as error:
        logger.exception("Database readiness check failed")
        raise HTTPException(
            status_code=503,
            detail="Database is unavailable",
        ) from error
    return {"status": "ready", "database": "connected"}


# ---------------------------------------------------------------- vision model


def _resolve_model_path() -> tuple[Path | None, str]:
    """Return the weights file to use and where it came from."""
    configured = os.environ.get("TRAFFIX_MODEL_PATH")
    if configured:
        path = Path(configured).expanduser()
        return (path if path.is_file() else None), "TRAFFIX_MODEL_PATH"
    if MODEL_DIR.is_dir():
        candidates = sorted(
            (item for item in MODEL_DIR.iterdir() if item.suffix.lower() in MODEL_EXTENSIONS),
            key=lambda item: item.name,
        )
        if candidates:
            return candidates[0], "storage/models"
    return None, "none"


AUTO_IMAGE_SIZE_MIN = 1280
AUTO_IMAGE_SIZE_MAX = 1920


def _image_size_setting() -> int | str:
    """TRAFFIX_IMAGE_SIZE as a fixed pixel size, or "auto" (the default)."""
    raw = os.environ.get("TRAFFIX_IMAGE_SIZE", "auto").strip().lower()
    if raw in ("", "auto"):
        return "auto"
    try:
        return int(min(1920, max(320, float(raw))))
    except ValueError:
        return "auto"


def _resolve_image_size(setting: int | str, width: int, height: int) -> int:
    """Pick the model input size for a video.

    "auto" runs the model at the video's own resolution so that small, distant
    road users (aerial and high-mounted cameras) keep their pixels, within
    1280–1920 to bound CPU cost. Multiples of 32 match YOLO's stride.
    """
    if setting != "auto":
        return int(setting)
    long_side = max(width, height, 1)
    size = -(-long_side // 32) * 32
    return min(AUTO_IMAGE_SIZE_MAX, max(AUTO_IMAGE_SIZE_MIN, size))


def _analysis_settings() -> dict:
    return {
        "confidence": _env_float("TRAFFIX_CONFIDENCE", 0.35, 0.05, 0.95),
        "target_fps": _env_float("TRAFFIX_ANALYSIS_FPS", 10, 1, 60),
        "min_track_frames": _env_int("TRAFFIX_MIN_TRACK_FRAMES", 3, 1, 30),
        "image_size": _image_size_setting(),
    }


def _vision_dependencies() -> dict[str, bool]:
    return {
        name: importlib.util.find_spec(module) is not None
        for name, module in (
            ("opencv", "cv2"),
            ("ultralytics", "ultralytics"),
            ("supervision", "supervision"),
        )
    }


@app.get("/api/models/vision")
def vision_model_status(_: dict = Depends(require_user)) -> dict:
    model_path, source = _resolve_model_path()
    dependencies = _vision_dependencies()
    configured = os.environ.get("TRAFFIX_MODEL_PATH")
    if model_path is None and configured:
        problem = f"TRAFFIX_MODEL_PATH points to a file that does not exist: {configured}"
    elif model_path is None:
        problem = (
            "No model weights found. Set TRAFFIX_MODEL_PATH or place a YOLO "
            f"weights file in {MODEL_DIR}."
        )
    elif not all(dependencies.values()):
        missing = ", ".join(name for name, ok in dependencies.items() if not ok)
        problem = f"Missing vision dependencies: {missing}. Install backend/requirements-vision.txt."
    else:
        problem = None
    return {
        "ready": problem is None,
        "problem": problem,
        "model_file": model_path.name if model_path else None,
        "model_size_bytes": model_path.stat().st_size if model_path else None,
        "model_source": source,
        "dependencies": dependencies,
        "tracker": "ByteTrack (Supervision)",
        "settings": _analysis_settings(),
        "counted_classes": sorted(TRAFFIC_LABELS),
    }


# --------------------------------------------------------------------- surveys


@app.get("/api/surveys")
def list_surveys(_: dict = Depends(require_user)) -> list[dict]:
    with engine.connect() as connection:
        survey_rows = connection.execute(
            select(surveys).order_by(surveys.c.created_at.desc())
        ).mappings().all()
        response = []
        for survey in survey_rows:
            item = dict(survey)
            video_rows = connection.execute(
                select(
                    videos.c.id,
                    videos.c.filename,
                    videos.c.size_bytes,
                    videos.c.uploaded_at,
                    videos.c.uploaded_by,
                )
                .where(videos.c.survey_id == survey["id"])
                .order_by(videos.c.uploaded_at.desc())
            ).mappings().all()
            item["videos"] = []
            for video in video_rows:
                video_item = dict(video)
                latest_job = connection.execute(
                    select(jobs)
                    .where(jobs.c.video_id == video["id"])
                    .order_by(jobs.c.created_at.desc())
                    .limit(1)
                ).mappings().first()
                video_item["latest_job"] = (
                    _job_dict(latest_job) if latest_job else None
                )
                item["videos"].append(video_item)
            response.append(item)
        names = people(
            connection,
            [survey["created_by"] for survey in response]
            + [video["uploaded_by"] for survey in response for video in survey["videos"]]
            + [
                video["latest_job"]["requested_by"]
                for survey in response
                for video in survey["videos"]
                if video["latest_job"]
            ],
        )
        for survey in response:
            survey["created_by"] = names.get(survey["created_by"])
            for video in survey["videos"]:
                video["uploaded_by"] = names.get(video["uploaded_by"])
                if video["latest_job"]:
                    video["latest_job"]["requested_by"] = names.get(video["latest_job"]["requested_by"])
        return response


@app.post("/api/surveys", status_code=201)
def create_survey(payload: SurveyCreate, user: dict = Depends(require_user)) -> dict:
    cleaned = {key: value.strip() for key, value in payload.model_dump().items()}
    if len(cleaned["name"]) < 2 or len(cleaned["intersection"]) < 2:
        raise HTTPException(
            status_code=422,
            detail="Survey name and intersection need at least 2 characters.",
        )
    survey = {
        "id": str(uuid4()),
        **cleaned,
        "created_at": _now(),
        "created_by": user["id"],
    }
    with engine.begin() as connection:
        connection.execute(insert(surveys).values(**survey))
    return {**survey, "created_by": accounts.person(user), "videos": []}


def _require_owner_or_admin(user: dict, owner_id: str | None, what: str) -> None:
    if user["role"] != "admin" and owner_id != user["id"]:
        raise HTTPException(
            status_code=403,
            detail=f"Only the person who added this {what} or an administrator can delete it.",
        )


def _has_active_job(connection, video_ids: list[str]) -> bool:
    if not video_ids:
        return False
    return connection.execute(
        select(jobs.c.id)
        .where(jobs.c.video_id.in_(video_ids))
        .where(jobs.c.status.in_(ACTIVE_JOB_STATES))
        .limit(1)
    ).first() is not None


def _job_ids_for(connection, video_ids: list[str]) -> list[str]:
    if not video_ids:
        return []
    return list(
        connection.execute(select(jobs.c.id).where(jobs.c.video_id.in_(video_ids))).scalars()
    )


def _detections_path(job_id: str) -> Path:
    return DETECTIONS_DIR / f"{job_id}.json"


def _remove_detections(job_ids: list[str]) -> None:
    for job_id in job_ids:
        _detections_path(job_id).unlink(missing_ok=True)


@app.delete("/api/surveys/{survey_id}", status_code=204)
def delete_survey(survey_id: str, user: dict = Depends(require_user)) -> None:
    with engine.begin() as connection:
        survey = connection.execute(
            select(surveys.c.id, surveys.c.created_by).where(surveys.c.id == survey_id)
        ).first()
        if survey is None:
            raise HTTPException(status_code=404, detail="Survey not found")
        _require_owner_or_admin(user, survey[1], "survey")
        video_rows = connection.execute(
            select(videos.c.id, videos.c.storage_path).where(
                videos.c.survey_id == survey_id
            )
        ).mappings().all()
        video_ids = [row["id"] for row in video_rows]
        if _has_active_job(connection, video_ids):
            raise HTTPException(
                status_code=409,
                detail="Wait for running analysis to finish before deleting this survey.",
            )
        job_ids = _job_ids_for(connection, video_ids)
        if video_ids:
            connection.execute(delete(jobs).where(jobs.c.video_id.in_(video_ids)))
            connection.execute(delete(videos).where(videos.c.id.in_(video_ids)))
        connection.execute(delete(surveys).where(surveys.c.id == survey_id))
    for row in video_rows:
        Path(row["storage_path"]).unlink(missing_ok=True)
    _remove_detections(job_ids)


# ---------------------------------------------------------------------- videos


@app.post("/api/surveys/{survey_id}/videos", status_code=201)
async def upload_video(
    survey_id: str, file: UploadFile = File(...), user: dict = Depends(require_user)
) -> dict:
    extension = Path(file.filename or "").suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported video format. Use: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    with engine.connect() as connection:
        survey_exists = connection.execute(
            select(surveys.c.id).where(surveys.c.id == survey_id)
        ).first()
    if not survey_exists:
        raise HTTPException(status_code=404, detail="Survey not found")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    video_id = str(uuid4())
    destination = UPLOAD_DIR / f"{video_id}{extension}"
    size_bytes = 0
    try:
        with destination.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size_bytes += len(chunk)
                if size_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="Video exceeds the 500 MB upload limit",
                    )
                output.write(chunk)
        if size_bytes == 0:
            raise HTTPException(status_code=400, detail="Uploaded video is empty")
        video = {
            "id": video_id,
            "survey_id": survey_id,
            "filename": Path(file.filename or f"recording{extension}").name,
            "storage_path": str(destination),
            "size_bytes": size_bytes,
            "uploaded_at": _now(),
            "uploaded_by": user["id"],
        }
        with engine.begin() as connection:
            connection.execute(insert(videos).values(**video))
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        await file.close()

    public = {key: value for key, value in video.items() if key != "storage_path"}
    return {**public, "uploaded_by": accounts.person(user)}


@app.get("/api/videos/{video_id}/file")
def video_file(video_id: str, _: dict = Depends(require_user)) -> FileResponse:
    with engine.connect() as connection:
        video = connection.execute(
            select(videos.c.storage_path, videos.c.filename).where(
                videos.c.id == video_id
            )
        ).mappings().first()
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found")
    path = Path(video["storage_path"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Video file is missing from storage")
    return FileResponse(
        path,
        media_type=VIDEO_MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"),
        filename=video["filename"],
        content_disposition_type="inline",
    )


@app.delete("/api/videos/{video_id}", status_code=204)
def delete_video(video_id: str, user: dict = Depends(require_user)) -> None:
    with engine.begin() as connection:
        video = connection.execute(
            select(videos.c.storage_path, videos.c.uploaded_by).where(videos.c.id == video_id)
        ).mappings().first()
        if video is None:
            raise HTTPException(status_code=404, detail="Video not found")
        _require_owner_or_admin(user, video["uploaded_by"], "recording")
        if _has_active_job(connection, [video_id]):
            raise HTTPException(
                status_code=409,
                detail="Wait for this video's analysis to finish before deleting it.",
            )
        job_ids = _job_ids_for(connection, [video_id])
        connection.execute(delete(jobs).where(jobs.c.video_id == video_id))
        connection.execute(delete(videos).where(videos.c.id == video_id))
    Path(video["storage_path"]).unlink(missing_ok=True)
    _remove_detections(job_ids)


# -------------------------------------------------------------------- analysis


def _set_job(
    job_id: str,
    status: str,
    *,
    progress: float | None = None,
    result: dict | None = None,
    error: str | None = None,
) -> None:
    values: dict = {"status": status, "error": error, "updated_at": _now()}
    if progress is not None:
        values["progress"] = round(min(1.0, max(0.0, progress)), 4)
    if result is not None:
        values["result_json"] = json.dumps(result)
    with engine.begin() as connection:
        connection.execute(update(jobs).where(jobs.c.id == job_id).values(**values))


def _timeline(first_seen: dict[int, tuple[str, float]], duration: float | None) -> dict:
    """Bucket new tracks by when they first appeared, for a simple activity chart."""
    if not first_seen:
        return {"bin_seconds": None, "bins": []}
    last = max(seconds for _, seconds in first_seen.values())
    span = max(duration or 0, last, 1)
    bin_seconds = next(
        (size for size in (5, 10, 15, 30, 60, 120, 300, 600, 900) if span / size <= 40),
        900,
    )
    bins: list[dict[str, int]] = [{} for _ in range(int(span // bin_seconds) + 1)]
    for label, seconds in first_seen.values():
        bucket = bins[min(len(bins) - 1, int(seconds // bin_seconds))]
        bucket[label] = bucket.get(label, 0) + 1
    return {"bin_seconds": bin_seconds, "bins": bins}


def _save_detections(
    job_id: str,
    *,
    width: int,
    height: int,
    sample_seconds: float,
    confirmed: set[int],
    labels: dict[int, str],
    first_seen: dict[int, tuple[str, float]],
    counted_at: dict[int, float],
    hits: dict[int, int],
    confidence_sums: dict[int, float],
    frame_boxes: list[tuple[float, int, list[tuple]]],
) -> bool:
    """Write the boxes of counted tracks so the player can draw them over the video.

    Coordinates are fractions of the frame (0–1), so the overlay scales with the
    player. Only counted tracks are kept, matching the totals in the result.
    """
    if width <= 0 or height <= 0:
        return False

    def norm(value: float, size: int) -> float:
        return round(min(1.0, max(0.0, value / size)), 4)

    frames = []
    for seconds, index, boxes in frame_boxes:
        kept = [
            [track, norm(x1, width), norm(y1, height), norm(x2, width), norm(y2, height), round(conf, 2)]
            for track, x1, y1, x2, y2, conf in boxes
            if track in confirmed
        ]
        if kept:
            frames.append({"t": round(seconds, 3), "frame": index, "boxes": kept})
    payload = {
        "version": 1,
        "width": width,
        "height": height,
        "sample_seconds": round(sample_seconds, 4),
        "box_format": ["track", "x1", "y1", "x2", "y2", "confidence"],
        "tracks": {
            str(track): {
                "label": labels[track],
                "first_seen": first_seen[track][1],
                "counted_at": counted_at.get(track, first_seen[track][1]),
                "frames": hits[track],
                "confidence": round(confidence_sums[track] / hits[track], 3),
            }
            for track in sorted(confirmed)
        },
        "frames": frames,
    }
    try:
        DETECTIONS_DIR.mkdir(parents=True, exist_ok=True)
        _detections_path(job_id).write_text(json.dumps(payload, separators=(",", ":")))
    except OSError:
        logger.exception("Could not save detections for job %s", job_id)
        return False
    return True


def _analyze_video(job_id: str, video_path: str) -> None:
    model_path, _ = _resolve_model_path()
    if model_path is None:
        _set_job(
            job_id,
            "failed",
            error=(
                "Vision model not configured. Install the optional vision "
                "dependencies and set TRAFFIX_MODEL_PATH to a local YOLO model file "
                f"(or place one in {MODEL_DIR})."
            ),
        )
        return

    settings = _analysis_settings()
    capture = None
    started = time.monotonic()
    try:
        import cv2
        import supervision as sv
        from ultralytics import YOLO

        model = YOLO(str(model_path))
        names: dict[int, str] = {int(key): str(value) for key, value in model.names.items()}
        traffic_ids = [key for key, name in names.items() if name.lower() in TRAFFIC_LABELS]
        # A custom model with its own class names is counted in full.
        class_filter = traffic_ids or None

        capture = cv2.VideoCapture(video_path)
        if not capture.isOpened():
            raise ValueError(
                "OpenCV could not decode this video. Try an MP4 encoded with H.264."
            )

        fps = capture.get(cv2.CAP_PROP_FPS) or 0
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
        image_size = _resolve_image_size(settings["image_size"], width, height)
        stride = max(1, round(fps / settings["target_fps"])) if fps > 0 else 1
        effective_fps = fps / stride if fps > 0 else settings["target_fps"]
        tracker = sv.ByteTrack(frame_rate=max(1, round(effective_fps)))

        hits: dict[int, int] = {}
        confidence_sums: dict[int, float] = {}
        labels: dict[int, str] = {}
        first_seen: dict[int, tuple[str, float]] = {}
        # When each track reached min_track_frames, i.e. the moment it was counted.
        counted_at: dict[int, float] = {}
        # (seconds, frame index, [(track, x1, y1, x2, y2, confidence), ...]) per analyzed frame.
        frame_boxes: list[tuple[float, int, list[tuple]]] = []
        frame_index = 0
        analyzed_frames = 0
        last_progress_write = 0.0
        _set_job(job_id, "processing", progress=0)

        while True:
            if frame_index % stride:
                if not capture.grab():
                    break
                frame_index += 1
                continue
            ok, frame = capture.read()
            if not ok:
                break
            detection_result = model(
                frame,
                verbose=False,
                conf=settings["confidence"],
                classes=class_filter,
                imgsz=image_size,
            )[0]
            detections = sv.Detections.from_ultralytics(detection_result)
            tracked = tracker.update_with_detections(detections)
            if tracked.tracker_id is not None and tracked.class_id is not None:
                confidences = (
                    tracked.confidence
                    if tracked.confidence is not None
                    else [0.0] * len(tracked.tracker_id)
                )
                seconds = frame_index / fps if fps > 0 else analyzed_frames / effective_fps
                boxes: list[tuple] = []
                for class_id, tracker_id, confidence, xyxy in zip(
                    tracked.class_id, tracked.tracker_id, confidences, tracked.xyxy
                ):
                    track = int(tracker_id)
                    label = names.get(int(class_id), str(class_id))
                    hits[track] = hits.get(track, 0) + 1
                    confidence_sums[track] = confidence_sums.get(track, 0.0) + float(confidence)
                    labels[track] = label
                    first_seen.setdefault(track, (label, round(seconds, 2)))
                    if hits[track] == settings["min_track_frames"]:
                        counted_at[track] = round(seconds, 2)
                    boxes.append((track, *(float(value) for value in xyxy), float(confidence)))
                if boxes:
                    frame_boxes.append((seconds, frame_index, boxes))
            analyzed_frames += 1
            frame_index += 1

            now = time.monotonic()
            if frame_count > 0 and now - last_progress_write >= 1.0:
                _set_job(job_id, "processing", progress=frame_index / frame_count)
                last_progress_write = now

        # Tracks seen in only a frame or two are usually flicker or false positives.
        confirmed = [
            track for track, count in hits.items() if count >= settings["min_track_frames"]
        ]
        counts: dict[str, int] = {}
        mean_confidence: dict[str, list[float]] = {}
        for track in confirmed:
            label = labels[track]
            counts[label] = counts.get(label, 0) + 1
            mean_confidence.setdefault(label, []).append(confidence_sums[track] / hits[track])

        duration = frame_count / fps if fps > 0 and frame_count > 0 else None
        detections_saved = _save_detections(
            job_id,
            width=width,
            height=height,
            sample_seconds=(stride / fps) if fps > 0 else 1 / effective_fps,
            confirmed=set(confirmed),
            labels=labels,
            first_seen=first_seen,
            counted_at=counted_at,
            hits=hits,
            confidence_sums=confidence_sums,
            frame_boxes=frame_boxes,
        )
        _set_job(
            job_id,
            "completed",
            progress=1,
            result={
                "video": {
                    "width": width,
                    "height": height,
                    "fps": round(fps, 2) if fps > 0 else None,
                    "duration_seconds": round(duration, 2) if duration else None,
                    "frames_analyzed": analyzed_frames,
                },
                "unique_tracks_by_class": dict(sorted(counts.items())),
                "mean_confidence_by_class": {
                    label: round(sum(values) / len(values), 3)
                    for label, values in sorted(mean_confidence.items())
                },
                "discarded_short_tracks": len(hits) - len(confirmed),
                "detections_available": detections_saved,
                "timeline": _timeline(
                    {track: first_seen[track] for track in confirmed}, duration
                ),
                "model": {
                    "file": model_path.name,
                    "tracker": "ByteTrack",
                    "frame_stride": stride,
                    **settings,
                    "image_size": image_size,
                    "image_size_mode": "auto" if settings["image_size"] == "auto" else "fixed",
                },
                "processing_seconds": round(time.monotonic() - started, 1),
                "measurement_note": (
                    "Unique tracked objects in this recording; not validated traffic "
                    "counts or turning-movement measurements."
                ),
            },
        )
    except ImportError:
        _set_job(
            job_id,
            "failed",
            error=(
                "Optional vision dependencies are unavailable. Install "
                "backend/requirements-vision.txt in a supported Python environment."
            ),
        )
        logger.exception("Vision dependency import failed")
    except Exception as error:
        _set_job(job_id, "failed", error=f"Video analysis failed: {error}")
        logger.exception("Video analysis failed for job %s", job_id)
    finally:
        if capture is not None:
            capture.release()


@app.post("/api/videos/{video_id}/analyze", status_code=202)
def start_analysis(
    video_id: str, background_tasks: BackgroundTasks, user: dict = Depends(require_user)
) -> dict[str, str]:
    with engine.begin() as connection:
        video = connection.execute(
            select(videos.c.id, videos.c.storage_path).where(
                videos.c.id == video_id
            )
        ).mappings().first()
        if video is None:
            raise HTTPException(status_code=404, detail="Video not found")
        if _has_active_job(connection, [video_id]):
            raise HTTPException(
                status_code=409,
                detail="This video is already being analyzed.",
            )
        job = {
            "id": str(uuid4()),
            "video_id": video_id,
            "status": "queued",
            "progress": 0,
            "created_at": _now(),
            "updated_at": _now(),
            "requested_by": user["id"],
        }
        connection.execute(insert(jobs).values(**job))
    background_tasks.add_task(_analyze_video, job["id"], video["storage_path"])
    return {"id": job["id"], "status": job["status"]}


@app.get("/api/jobs/{job_id}/detections")
def get_job_detections(job_id: str, _: dict = Depends(require_user)) -> FileResponse:
    """Per-frame boxes of the road users this analysis counted."""
    with engine.connect() as connection:
        exists = connection.execute(select(jobs.c.id).where(jobs.c.id == job_id)).first()
    if exists is None:
        raise HTTPException(status_code=404, detail="Processing job not found")
    path = _detections_path(job_id)
    if not path.is_file():
        raise HTTPException(
            status_code=404,
            detail="No vehicle boxes were saved for this analysis. Analyze the video again to see them.",
        )
    return FileResponse(path, media_type="application/json")


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str, _: dict = Depends(require_user)) -> dict:
    with engine.connect() as connection:
        job = connection.execute(
            select(jobs).where(jobs.c.id == job_id)
        ).mappings().first()
    if job is None:
        raise HTTPException(status_code=404, detail="Processing job not found")
    return _job_dict(job)
