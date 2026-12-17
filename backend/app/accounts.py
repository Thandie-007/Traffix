"""TRAFFIX accounts: profiles, sign-in sessions, password resets and feedback.

Everything stays in the local SQLite database. Sessions are HttpOnly cookies, so
signing in on MONITOR also signs you in on ENGINEER (same host, different port).
Password resets use one-time codes an administrator hands over in person, because
a local-first install has no email service to send reset links.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import (
    Boolean,
    Column,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    delete,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.engine import Connection, Engine

# ------------------------------------------------------------------- schema

metadata = MetaData()

users = Table(
    "users",
    metadata,
    Column("id", String(36), primary_key=True),
    # Names are stored as two parts and never as one "full name".
    Column("first_names", String(60), nullable=False),
    Column("surname", String(60), nullable=False),
    Column("email", String(254), nullable=False, unique=True),
    Column("phone", String(32), nullable=False, default=""),
    Column("role", String(20), nullable=False),
    Column("password_hash", Text, nullable=False),
    Column("active", Boolean, nullable=False, default=True),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("last_sign_in_at", String(40)),
)
sessions = Table(
    "sessions",
    metadata,
    Column("token_hash", String(64), primary_key=True),
    Column("user_id", String(36), nullable=False, index=True),
    Column("created_at", String(40), nullable=False),
    Column("expires_at", String(40), nullable=False),
)
reset_codes = Table(
    "reset_codes",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("user_id", String(36), nullable=False, index=True),
    Column("code_hash", String(64), nullable=False),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
    Column("expires_at", String(40), nullable=False),
    Column("used_at", String(40)),
)
feedback = Table(
    "feedback",
    metadata,
    Column("id", String(16), primary_key=True),
    Column("number", Integer, nullable=False, unique=True),
    Column("title", String(160), nullable=False),
    Column("module", String(20), nullable=False),
    Column("intersection", String(160), nullable=False),
    Column("confidence", Integer, nullable=False, default=0),
    Column("source", String(60), nullable=False),
    Column("original", Text, nullable=False),
    Column("correction", Text, nullable=False),
    Column("status", String(20), nullable=False),
    Column("submitted_by", String(36)),
    Column("reviewed_by", String(36)),
    Column("reviewed_at", String(40)),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
)


class _State:
    engine: Engine | None = None


state = _State()


def _engine() -> Engine:
    if state.engine is None:
        raise RuntimeError("accounts.configure(engine) has not been called")
    return state.engine


def configure(engine: Engine) -> None:
    """Create the account tables and seed demo feedback on first run."""
    state.engine = engine
    metadata.create_all(engine)
    _seed_feedback()


# ----------------------------------------------------------------- constants

Role = Literal["field_monitor", "engineer", "reviewer", "admin"]
ROLE_LABELS = {
    "field_monitor": "Field monitor",
    "engineer": "Engineer",
    "reviewer": "Reviewer",
    "admin": "Administrator",
}
REVIEW_ROLES = {"reviewer", "engineer", "admin"}
FeedbackModule = Literal["TRAFFIX AI", "MONITOR", "SIGNAL", "SAFETY", "SECURE"]
FeedbackStatus = Literal["Needs review", "Approved", "Rejected"]

SESSION_COOKIE = "traffix_session"
SESSION_DAYS = 14
RESET_CODE_MINUTES = 30
RESET_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I mix-ups
MAX_FAILED_ATTEMPTS = 5
FAILURE_WINDOW_SECONDS = 600

NAME_PATTERN = re.compile(r"^[^\W\d_]+(?:[ '\-][^\W\d_]+)*$")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_PATTERN = re.compile(r"^\+?[0-9 ()\-]+$")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _later(**delta: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).isoformat()


# ---------------------------------------------------------------- validation


def clean_name(value: str, label: str) -> str:
    """Trim, collapse inner spaces and check a name part. Never re-capitalises."""
    value = unicodedata.normalize("NFC", value).replace("’", "'")
    value = " ".join(value.split())
    if not value:
        raise ValueError(f"{label} is required.")
    if len(value) > 60:
        raise ValueError(f"{label} must be 60 characters or fewer.")
    if not NAME_PATTERN.match(value):
        raise ValueError(
            f"{label} can only contain letters, spaces, hyphens (-) and apostrophes (')."
        )
    return value


def clean_email(value: str) -> str:
    value = value.strip().lower()
    if not value:
        raise ValueError("Email address is required.")
    if len(value) > 254 or not EMAIL_PATTERN.match(value):
        raise ValueError("Enter a valid email address, like name@example.com.")
    return value


def clean_phone(value: str) -> str:
    value = " ".join(value.split())
    if not value:
        return ""
    digits = sum(character.isdigit() for character in value)
    if not PHONE_PATTERN.match(value) or not 7 <= digits <= 15:
        raise ValueError(
            "Enter a valid phone number with 7 to 15 digits, like +263 77 123 4567."
        )
    return value


def check_password(value: str) -> str:
    if len(value) < 8:
        raise ValueError("Password must be at least 8 characters.")
    if len(value) > 128:
        raise ValueError("Password must be 128 characters or fewer.")
    if not any(character.isalpha() for character in value) or not any(
        character.isdigit() for character in value
    ):
        raise ValueError("Password must include at least one letter and one number.")
    return value


def clean_text(value: str, label: str, max_length: int, required: bool = True) -> str:
    value = value.strip()
    if required and not value:
        raise ValueError(f"{label} is required.")
    if len(value) > max_length:
        raise ValueError(f"{label} must be {max_length} characters or fewer.")
    return value


class _Strict(BaseModel):
    # Unknown fields (for example "name" or "full_name") are refused, not ignored.
    model_config = ConfigDict(extra="forbid")


class _ProfileFields(_Strict):
    first_names: str | None = None
    surname: str | None = None
    email: str | None = None
    phone: str | None = None

    @field_validator("first_names")
    @classmethod
    def _first(cls, value: str | None) -> str | None:
        return None if value is None else clean_name(value, "First name(s)")

    @field_validator("surname")
    @classmethod
    def _surname(cls, value: str | None) -> str | None:
        return None if value is None else clean_name(value, "Surname")

    @field_validator("email")
    @classmethod
    def _email(cls, value: str | None) -> str | None:
        return None if value is None else clean_email(value)

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return None if value is None else clean_phone(value)


class RegisterIn(_ProfileFields):
    first_names: str
    surname: str
    email: str
    phone: str = ""
    role: Role
    password: str

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        return check_password(value)


class ProfileUpdate(_ProfileFields):
    pass


class AdminUserUpdate(_ProfileFields):
    role: Role | None = None
    active: bool | None = None


class LoginIn(_Strict):
    user_id: str | None = None
    email: str | None = None
    password: str = Field(max_length=128)


class PasswordChange(_Strict):
    current_password: str = Field(max_length=128)
    new_password: str

    @field_validator("new_password")
    @classmethod
    def _password(cls, value: str) -> str:
        return check_password(value)


class ResetIn(_Strict):
    email: str
    code: str = Field(max_length=20)
    new_password: str

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return clean_email(value)

    @field_validator("new_password")
    @classmethod
    def _password(cls, value: str) -> str:
        return check_password(value)


class FeedbackIn(_Strict):
    title: str
    module: FeedbackModule = "TRAFFIX AI"
    intersection: str = ""
    original: str
    correction: str

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return clean_text(value, "What needs correcting", 160)

    @field_validator("intersection")
    @classmethod
    def _intersection(cls, value: str) -> str:
        return clean_text(value, "Intersection", 160, required=False)

    @field_validator("original")
    @classmethod
    def _original(cls, value: str) -> str:
        return clean_text(value, "Original output", 4000)

    @field_validator("correction")
    @classmethod
    def _correction(cls, value: str) -> str:
        return clean_text(value, "Corrected answer", 4000)


class FeedbackUpdate(_Strict):
    correction: str | None = None
    status: FeedbackStatus | None = None

    @field_validator("correction")
    @classmethod
    def _correction(cls, value: str | None) -> str | None:
        return None if value is None else clean_text(value, "Corrected answer", 4000)


# ------------------------------------------------------------------ passwords


def _iterations() -> int:
    try:
        return max(1000, int(os.environ.get("TRAFFIX_PASSWORD_ITERATIONS", "240000")))
    except ValueError:
        return 240000


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    iterations = _iterations()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt, expected = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), base64.b64decode(salt), int(iterations)
        )
        return hmac.compare_digest(_b64(digest), expected)
    except (ValueError, TypeError):
        return False


# Spend the same time when the profile does not exist, so timing reveals nothing.
_DUMMY_HASH = hash_password("timing-equaliser-1")

_failures: dict[str, list[float]] = {}


def _check_throttle(key: str) -> None:
    cutoff = time.monotonic() - FAILURE_WINDOW_SECONDS
    recent = [moment for moment in _failures.get(key, []) if moment > cutoff]
    _failures[key] = recent
    if len(recent) >= MAX_FAILED_ATTEMPTS:
        raise HTTPException(
            status_code=429,
            detail="Too many incorrect attempts. Wait 10 minutes and try again.",
        )


def _record_failure(key: str) -> None:
    _failures.setdefault(key, []).append(time.monotonic())


# ---------------------------------------------------------------- user views


def display_name(row) -> str:
    return f"{row['first_names']} {row['surname']}"


def initials(row) -> str:
    return f"{row['first_names'][:1]}{row['surname'][:1]}".upper()


def person(row) -> dict:
    """The fields anyone signed in may see about another person."""
    return {
        "id": row["id"],
        "first_names": row["first_names"],
        "surname": row["surname"],
        "display_name": display_name(row),
        "initials": initials(row),
        "role": row["role"],
        "role_label": ROLE_LABELS.get(row["role"], row["role"]),
        "active": bool(row["active"]),
    }


def private_user(row) -> dict:
    """Everything except the password hash, for the person themself or an admin."""
    return {
        **person(row),
        "email": row["email"],
        "phone": row["phone"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "last_sign_in_at": row["last_sign_in_at"],
    }


def people(connection: Connection, ids) -> dict[str, dict]:
    """Look up the people behind a set of *_by columns in one query."""
    wanted = {value for value in ids if value}
    if not wanted:
        return {}
    rows = connection.execute(select(users).where(users.c.id.in_(wanted))).mappings()
    return {row["id"]: person(row) for row in rows}


def _user_by_id(connection: Connection, user_id: str):
    return connection.execute(select(users).where(users.c.id == user_id)).mappings().first()


# ------------------------------------------------------------------ sessions


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _start_session(connection: Connection, response: Response, user_id: str) -> None:
    token = secrets.token_urlsafe(32)
    connection.execute(
        insert(sessions).values(
            token_hash=_hash(token),
            user_id=user_id,
            created_at=_now(),
            expires_at=_later(days=SESSION_DAYS),
        )
    )
    connection.execute(
        update(users).where(users.c.id == user_id).values(last_sign_in_at=_now())
    )
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 24 * 3600,
        httponly=True,
        samesite="lax",
        path="/",
    )


def current_user_optional(request: Request) -> dict | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    with _engine().connect() as connection:
        row = connection.execute(
            select(users)
            .join(sessions, sessions.c.user_id == users.c.id)
            .where(sessions.c.token_hash == _hash(token))
            .where(sessions.c.expires_at > _now())
            .where(users.c.active.is_(True))
        ).mappings().first()
    return dict(row) if row else None


def require_user(user: dict | None = Depends(current_user_optional)) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    return user


def require_admin(user: dict = Depends(require_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Only an administrator can do this.")
    return user


def is_admin(user: dict) -> bool:
    return user["role"] == "admin"


# -------------------------------------------------------------------- routes

router = APIRouter(prefix="/api")


@router.get("/auth/status")
def auth_status(user: dict | None = Depends(current_user_optional)) -> dict:
    with _engine().connect() as connection:
        count = connection.execute(select(func.count()).select_from(users)).scalar_one()
    return {"has_users": count > 0, "user": private_user(user) if user else None}


@router.get("/auth/profiles")
def sign_in_profiles() -> list[dict]:
    """Profiles shown on the sign-in screen. Names only: no email or phone."""
    with _engine().connect() as connection:
        rows = connection.execute(
            select(users)
            .where(users.c.active.is_(True))
            .order_by(users.c.first_names, users.c.surname)
        ).mappings()
        return [person(row) for row in rows]


@router.post("/auth/register", status_code=201)
def register(payload: RegisterIn, response: Response) -> dict:
    with _engine().begin() as connection:
        first_account = (
            connection.execute(select(func.count()).select_from(users)).scalar_one() == 0
        )
        # The first account sets the system up, so it is always an administrator.
        role = "admin" if first_account else payload.role
        if role == "admin" and not first_account:
            raise HTTPException(
                status_code=403,
                detail="Only an administrator can create administrator accounts.",
            )
        user_id = _insert_user(connection, payload, role)
        _start_session(connection, response, user_id)
        return {"user": private_user(_user_by_id(connection, user_id))}


def _insert_user(connection: Connection, payload: RegisterIn, role: str) -> str:
    _ensure_email_free(connection, payload.email)
    user_id = str(uuid4())
    now = _now()
    connection.execute(
        insert(users).values(
            id=user_id,
            first_names=payload.first_names,
            surname=payload.surname,
            email=payload.email,
            phone=payload.phone,
            role=role,
            password_hash=hash_password(payload.password),
            active=True,
            created_at=now,
            updated_at=now,
        )
    )
    return user_id


def _ensure_email_free(connection: Connection, email: str, except_id: str | None = None) -> None:
    query = select(users.c.id).where(users.c.email == email)
    if except_id:
        query = query.where(users.c.id != except_id)
    if connection.execute(query).first():
        raise HTTPException(
            status_code=409, detail="An account with this email address already exists."
        )


@router.post("/auth/login")
def login(payload: LoginIn, response: Response) -> dict:
    if not payload.user_id and not payload.email:
        raise HTTPException(status_code=422, detail="Choose a profile or enter your email address.")
    key = payload.user_id or (payload.email or "").strip().lower()
    _check_throttle(key)
    with _engine().begin() as connection:
        query = select(users)
        query = (
            query.where(users.c.id == payload.user_id)
            if payload.user_id
            else query.where(users.c.email == key)
        )
        row = connection.execute(query).mappings().first()
        if row is None:
            verify_password(payload.password, _DUMMY_HASH)
            _record_failure(key)
            raise HTTPException(status_code=401, detail="That email address or password is not correct.")
        if not verify_password(payload.password, row["password_hash"]):
            _record_failure(key)
            raise HTTPException(status_code=401, detail="That password is not correct.")
        if not row["active"]:
            raise HTTPException(
                status_code=403,
                detail="This profile has been switched off. Ask an administrator to turn it back on.",
            )
        _failures.pop(key, None)
        _start_session(connection, response, row["id"])
        return {"user": private_user(_user_by_id(connection, row["id"]))}


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response) -> None:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        with _engine().begin() as connection:
            connection.execute(delete(sessions).where(sessions.c.token_hash == _hash(token)))
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/auth/me")
def me(user: dict = Depends(require_user)) -> dict:
    return private_user(user)


@router.patch("/auth/me")
def update_me(payload: ProfileUpdate, user: dict = Depends(require_user)) -> dict:
    return _update_user(user["id"], payload.model_dump(exclude_none=True), actor=user)


@router.post("/auth/password", status_code=204)
def change_password(payload: PasswordChange, user: dict = Depends(require_user)) -> None:
    if not verify_password(payload.current_password, user["password_hash"]):
        raise HTTPException(status_code=400, detail="Your current password is not correct.")
    with _engine().begin() as connection:
        connection.execute(
            update(users)
            .where(users.c.id == user["id"])
            .values(password_hash=hash_password(payload.new_password), updated_at=_now())
        )


@router.post("/auth/reset", status_code=204)
def reset_password(payload: ResetIn) -> None:
    key = f"reset:{payload.email}"
    _check_throttle(key)
    code = re.sub(r"[\s-]", "", payload.code).upper()
    invalid = HTTPException(
        status_code=400,
        detail="That reset code is not valid or has expired. Ask an administrator for a new one.",
    )
    with _engine().begin() as connection:
        user = connection.execute(
            select(users).where(users.c.email == payload.email).where(users.c.active.is_(True))
        ).mappings().first()
        if user is None:
            _record_failure(key)
            raise invalid
        match = connection.execute(
            select(reset_codes.c.id)
            .where(reset_codes.c.user_id == user["id"])
            .where(reset_codes.c.code_hash == _hash(code))
            .where(reset_codes.c.used_at.is_(None))
            .where(reset_codes.c.expires_at > _now())
        ).first()
        if match is None:
            _record_failure(key)
            raise invalid
        connection.execute(
            update(reset_codes).where(reset_codes.c.id == match[0]).values(used_at=_now())
        )
        connection.execute(
            update(users)
            .where(users.c.id == user["id"])
            .values(password_hash=hash_password(payload.new_password), updated_at=_now())
        )
        # A reset signs the person out everywhere.
        connection.execute(delete(sessions).where(sessions.c.user_id == user["id"]))
    _failures.pop(key, None)


def create_reset_code(user_id: str, created_by: str | None) -> dict:
    """Issue a one-time code. Used by the admin API and by `python -m backend.app.manage`."""
    raw = "".join(secrets.choice(RESET_ALPHABET) for _ in range(8))
    expires_at = _later(minutes=RESET_CODE_MINUTES)
    with _engine().begin() as connection:
        if _user_by_id(connection, user_id) is None:
            raise HTTPException(status_code=404, detail="Profile not found.")
        # Only the newest code works.
        connection.execute(
            update(reset_codes)
            .where(reset_codes.c.user_id == user_id)
            .where(reset_codes.c.used_at.is_(None))
            .values(used_at=_now())
        )
        connection.execute(
            insert(reset_codes).values(
                id=str(uuid4()),
                user_id=user_id,
                code_hash=_hash(raw),
                created_by=created_by,
                created_at=_now(),
                expires_at=expires_at,
            )
        )
    return {"code": f"{raw[:4]}-{raw[4:]}", "expires_at": expires_at}


# ------------------------------------------------------------- user admin


@router.get("/users")
def list_users(include_inactive: bool = False, user: dict = Depends(require_user)) -> list[dict]:
    admin = is_admin(user)
    query = select(users).order_by(users.c.first_names, users.c.surname)
    if not (admin and include_inactive):
        query = query.where(users.c.active.is_(True))
    with _engine().connect() as connection:
        rows = connection.execute(query).mappings().all()
    return [private_user(row) if admin or row["id"] == user["id"] else person(row) for row in rows]


@router.post("/users", status_code=201)
def create_user(payload: RegisterIn, admin: dict = Depends(require_admin)) -> dict:
    with _engine().begin() as connection:
        user_id = _insert_user(connection, payload, payload.role)
        return private_user(_user_by_id(connection, user_id))


@router.get("/users/{user_id}")
def get_user(user_id: str, user: dict = Depends(require_user)) -> dict:
    with _engine().connect() as connection:
        row = _user_by_id(connection, user_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    return private_user(row) if is_admin(user) or row["id"] == user["id"] else person(row)


@router.patch("/users/{user_id}")
def patch_user(user_id: str, payload: AdminUserUpdate, user: dict = Depends(require_user)) -> dict:
    changes = payload.model_dump(exclude_none=True)
    if not is_admin(user):
        if user_id != user["id"]:
            raise HTTPException(status_code=403, detail="You can only edit your own profile.")
        if "role" in changes or "active" in changes:
            raise HTTPException(
                status_code=403, detail="Only an administrator can change roles or switch profiles off."
            )
    return _update_user(user_id, changes, actor=user)


def _update_user(user_id: str, changes: dict, actor: dict) -> dict:
    with _engine().begin() as connection:
        row = _user_by_id(connection, user_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Profile not found.")
        if "email" in changes:
            _ensure_email_free(connection, changes["email"], except_id=user_id)
        if changes.get("active") is False and user_id == actor["id"]:
            raise HTTPException(status_code=409, detail="You can't switch off your own profile.")
        losing_admin = row["role"] == "admin" and (
            changes.get("role", "admin") != "admin" or changes.get("active") is False
        )
        if losing_admin:
            other_admins = connection.execute(
                select(func.count())
                .select_from(users)
                .where(users.c.role == "admin")
                .where(users.c.active.is_(True))
                .where(users.c.id != user_id)
            ).scalar_one()
            if other_admins == 0:
                raise HTTPException(
                    status_code=409,
                    detail="TRAFFIX needs at least one active administrator. Make someone else an administrator first.",
                )
        if changes:
            connection.execute(
                update(users).where(users.c.id == user_id).values(**changes, updated_at=_now())
            )
        if changes.get("active") is False:
            connection.execute(delete(sessions).where(sessions.c.user_id == user_id))
        return private_user(_user_by_id(connection, user_id))


@router.post("/users/{user_id}/reset-code", status_code=201)
def issue_reset_code(user_id: str, admin: dict = Depends(require_admin)) -> dict:
    return create_reset_code(user_id, admin["id"])


# ------------------------------------------------------------------ feedback


def _feedback_rows(connection: Connection, where=None) -> list[dict]:
    query = select(feedback).order_by(feedback.c.created_at.desc(), feedback.c.number.desc())
    if where is not None:
        query = query.where(where)
    rows = connection.execute(query).mappings().all()
    names = people(connection, [row["submitted_by"] for row in rows] + [row["reviewed_by"] for row in rows])
    result = []
    for row in rows:
        item = {key: value for key, value in row.items() if key != "number"}
        item["submitted_by"] = names.get(row["submitted_by"])
        item["reviewed_by"] = names.get(row["reviewed_by"])
        result.append(item)
    return result


@router.get("/feedback")
def list_feedback(user: dict = Depends(require_user)) -> list[dict]:
    with _engine().connect() as connection:
        return _feedback_rows(connection)


@router.post("/feedback", status_code=201)
def create_feedback(payload: FeedbackIn, user: dict = Depends(require_user)) -> dict:
    with _engine().begin() as connection:
        number = (connection.execute(select(func.max(feedback.c.number))).scalar() or 1000) + 1
        now = _now()
        feedback_id = f"FB-{number}"
        connection.execute(
            insert(feedback).values(
                id=feedback_id,
                number=number,
                title=payload.title,
                module=payload.module,
                intersection=payload.intersection or "Intersection not specified",
                confidence=0,
                source=f"{ROLE_LABELS[user['role']]} submission",
                original=payload.original,
                correction=payload.correction,
                status="Needs review",
                submitted_by=user["id"],
                created_at=now,
                updated_at=now,
            )
        )
        return _feedback_rows(connection, feedback.c.id == feedback_id)[0]


@router.patch("/feedback/{feedback_id}")
def update_feedback(feedback_id: str, payload: FeedbackUpdate, user: dict = Depends(require_user)) -> dict:
    with _engine().begin() as connection:
        row = connection.execute(select(feedback).where(feedback.c.id == feedback_id)).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Feedback not found.")
        reviewer = user["role"] in REVIEW_ROLES
        own = row["submitted_by"] == user["id"]
        values: dict = {"updated_at": _now()}
        if payload.correction is not None:
            if not (reviewer or own):
                raise HTTPException(
                    status_code=403, detail="Only the submitter or a reviewer can edit this correction."
                )
            values["correction"] = payload.correction
        if payload.status is not None:
            if not reviewer:
                raise HTTPException(
                    status_code=403,
                    detail="Only reviewers, engineers and administrators can approve or reject feedback.",
                )
            if own and payload.status == "Approved" and not is_admin(user):
                raise HTTPException(
                    status_code=403,
                    detail="You can't approve your own correction. Ask another reviewer to check it.",
                )
            values.update(status=payload.status, reviewed_by=user["id"], reviewed_at=_now())
        connection.execute(update(feedback).where(feedback.c.id == feedback_id).values(**values))
        return _feedback_rows(connection, feedback.c.id == feedback_id)[0]


_STARTER_FEEDBACK = [
    (1048, "Queue length overstated in peak traffic", "MONITOR", "Samora Machel Ave & Julius Nyerere Way", 68, "Engineer correction",
     "The northbound queue reached approximately 24 vehicles.",
     "The northbound queue reached approximately 18 vehicles. Six vehicles were in the adjacent service lane.",
     "Needs review", "2026-12-07T08:42:00+00:00"),
    (1047, "Combi misclassified as a bus", "MONITOR", "Jason Moyo Ave & 7th Street", 74, "Engineer correction",
     "Vehicle class: bus", "Vehicle class: minibus / kombi", "Needs review", "2026-12-07T07:16:00+00:00"),
    (1042, "Signal explanation needs evidence citation", "TRAFFIX AI", "Samora Machel Ave & Julius Nyerere Way", 91, "Report feedback",
     "The current phasing is inefficient and should be changed.",
     "The observed northbound queue averaged 18 vehicles during the 16:00–17:00 survey. Review the signal plan and validate alternatives in SUMO before recommending a phase change.",
     "Approved", "2026-12-06T14:08:00+00:00"),
    (1038, "Pedestrian counted twice at crossing", "MONITOR", "Nelson Mandela Ave & Angwa Street", 62, "Engineer correction",
     "Pedestrian volume: 126 people", "Pedestrian volume: 119 people; seven detections were duplicate tracks.",
     "Approved", "2026-12-06T12:31:00+00:00"),
    (1031, "Unsupported red-light violation claim", "SAFETY", "Not assigned", 53, "Safety review",
     "Vehicle committed a red-light violation.",
     "Do not label as a violation: the signal aspect and stop line are not clearly visible in this clip.",
     "Rejected", "2026-12-05T09:24:00+00:00"),
]


def _seed_feedback() -> None:
    with _engine().begin() as connection:
        if connection.execute(select(func.count()).select_from(feedback)).scalar_one():
            return
        for number, title, module, intersection, confidence, source, original, correction, status, created in _STARTER_FEEDBACK:
            connection.execute(
                insert(feedback).values(
                    id=f"FB-{number}",
                    number=number,
                    title=title,
                    module=module,
                    intersection=intersection,
                    confidence=confidence,
                    source=source,
                    original=original,
                    correction=correction,
                    status=status,
                    created_at=created,
                    updated_at=created,
                )
            )
