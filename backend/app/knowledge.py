"""TRAFFIX knowledge base: governed reference sources and their precedence.

Each source keeps its full text plus *provisions*: the specific values it states
on a topic (for example the minimum survey length). When two approved sources
state different values on the same topic, TRAFFIX ranks them with the precedence
rules below and suggests which should apply, but a person must confirm. A
decision is tied to the exact provisions it was made on, so new input that
changes them reopens the question instead of being silently overruled.

Precedence, highest first:
1. Authority: law and regulation > approved local method > international or
   national standard > approved project report. Drafts and sources in review
   never decide anything.
2. Within the same authority, the more specific place wins (site > city >
   regional > national > international).
3. Then the newer effective date wins.
Anything still level is a tie, which only a person can settle.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import Column, ForeignKey, MetaData, String, Table, Text, delete, insert, select, update
from sqlalchemy.engine import Connection, Engine

from . import accounts
from .accounts import require_user

router = APIRouter(prefix="/api/knowledge")
metadata = MetaData()

Authority = Literal["regulation", "local_method", "standard", "project_report"]
Specificity = Literal["international", "national", "regional", "city", "site"]
SourceStatus = Literal["draft", "in_review", "approved", "retired"]
NextStep = Literal["apply", "request_update", "escalate"]

AUTHORITY_RANK: dict[str, int] = {"regulation": 1, "local_method": 2, "standard": 3, "project_report": 4}
AUTHORITY_LABEL = {
    "regulation": "Law and regulation",
    "local_method": "Approved local method",
    "standard": "Engineering standard",
    "project_report": "Project report",
}
SPECIFICITY_RANK: dict[str, int] = {"site": 1, "city": 2, "regional": 3, "national": 4, "international": 5}

knowledge_sources = Table(
    "knowledge_sources",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("title", String(200), nullable=False),
    Column("authority", String(30), nullable=False),
    Column("category", String(80), nullable=False, default=""),
    Column("jurisdiction", String(120), nullable=False, default=""),
    Column("specificity", String(20), nullable=False),
    Column("version", String(80), nullable=False, default=""),
    Column("effective_date", String(10)),
    Column("review_due", String(10)),
    Column("status", String(20), nullable=False, default="draft"),
    Column("summary", Text, nullable=False, default=""),
    Column("content", Text, nullable=False, default=""),
    Column("citation", String(500), nullable=False, default=""),
    Column("is_example", String(1), nullable=False, default="0"),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("approved_by", String(36)),
    Column("approved_at", String(40)),
)
knowledge_provisions = Table(
    "knowledge_provisions",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("source_id", String(36), ForeignKey("knowledge_sources.id"), nullable=False),
    Column("topic", String(80), nullable=False),
    Column("topic_label", String(160), nullable=False),
    Column("value", String(120), nullable=False),
    Column("statement", Text, nullable=False, default=""),
    Column("section", String(80), nullable=False, default=""),
    Column("created_by", String(36)),
    Column("created_at", String(40), nullable=False),
)
knowledge_decisions = Table(
    "knowledge_decisions",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("topic", String(80), nullable=False),
    Column("chosen_provision_id", String(36)),
    Column("next_step", String(20), nullable=False),
    Column("reason", Text, nullable=False, default=""),
    # The provisions the decision was made on; any change reopens the conflict.
    Column("fingerprint", Text, nullable=False),
    Column("decided_by", String(36)),
    Column("decided_at", String(40), nullable=False),
)


class _State:
    engine: Engine | None = None


state = _State()


def configure(engine: Engine) -> None:
    state.engine = engine
    metadata.create_all(engine)


def _engine() -> Engine:
    if state.engine is None:
        raise RuntimeError("knowledge.configure(engine) has not been called")
    return state.engine


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _require_reviewer(user: dict) -> None:
    if user["role"] not in accounts.REVIEW_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Only reviewers, engineers and administrators can do this.",
        )


def topic_key(label: str) -> str:
    """Stable key for a topic label, so "Minimum survey length" matches "minimum survey length "."""
    return re.sub(r"[^a-z0-9]+", "_", label.strip().lower()).strip("_")[:80]


def _normalise_value(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().lower())


# ------------------------------------------------------------------ precedence


def precedence_key(source: dict) -> tuple:
    """Smaller sorts first. Newer effective dates win, so the date is inverted."""
    date = source.get("effective_date") or ""
    inverted_date = "".join(chr(0x7F - ord(ch)) for ch in date) if date else "\x7f"
    return (
        AUTHORITY_RANK.get(source["authority"], 9),
        SPECIFICITY_RANK.get(source["specificity"], 9),
        inverted_date,
    )


def _why_first(winner: dict, runner_up: dict) -> str:
    if AUTHORITY_RANK[winner["authority"]] != AUTHORITY_RANK[runner_up["authority"]]:
        return (
            f"{AUTHORITY_LABEL[winner['authority']]} outranks "
            f"{AUTHORITY_LABEL[runner_up['authority']].lower()}."
        )
    if winner["specificity"] != runner_up["specificity"]:
        return (
            f"Same authority; {winner['jurisdiction'] or winner['specificity']} "
            f"({winner['specificity']}) is more specific than "
            f"{runner_up['jurisdiction'] or runner_up['specificity']} ({runner_up['specificity']})."
        )
    return (
        f"Same authority and place; the version effective {winner['effective_date']} "
        f"is newer than {runner_up['effective_date'] or 'an undated version'}."
    )


def _fingerprint(entries: list[dict]) -> str:
    return json.dumps(
        sorted(f"{entry['provision_id']}={_normalise_value(entry['value'])}" for entry in entries)
    )


def _source_brief(source: dict) -> dict:
    return {
        "id": source["id"],
        "title": source["title"],
        "authority": source["authority"],
        "authority_label": AUTHORITY_LABEL.get(source["authority"], source["authority"]),
        "jurisdiction": source["jurisdiction"],
        "specificity": source["specificity"],
        "version": source["version"],
        "effective_date": source["effective_date"],
        "status": source["status"],
    }


def _conflicts(connection: Connection, topic: str | None = None) -> list[dict]:
    """Every topic where sources disagree, with the suggested precedence and its state."""
    query = (
        select(
            knowledge_provisions.c.id.label("provision_id"),
            knowledge_provisions.c.topic,
            knowledge_provisions.c.topic_label,
            knowledge_provisions.c.value,
            knowledge_provisions.c.statement,
            knowledge_provisions.c.section,
            *[column for column in knowledge_sources.c],
        )
        .select_from(
            knowledge_provisions.join(
                knowledge_sources, knowledge_sources.c.id == knowledge_provisions.c.source_id
            )
        )
        .where(knowledge_sources.c.status != "retired")
    )
    if topic:
        query = query.where(knowledge_provisions.c.topic == topic)
    rows = connection.execute(query).mappings().all()

    by_topic: dict[str, list[dict]] = {}
    for row in rows:
        by_topic.setdefault(row["topic"], []).append(dict(row))

    history: dict[str, list[dict]] = {}
    for decision in connection.execute(
        select(knowledge_decisions).order_by(knowledge_decisions.c.decided_at.desc())
    ).mappings():
        history.setdefault(decision["topic"], []).append(dict(decision))
    names = accounts.people(
        connection, [d["decided_by"] for items in history.values() for d in items]
    )

    conflicts = []
    for key, entries in sorted(by_topic.items()):
        values = {_normalise_value(entry["value"]) for entry in entries}
        if len(values) < 2:
            continue
        eligible = sorted(
            (entry for entry in entries if entry["status"] == "approved"), key=precedence_key
        )
        pending = [entry for entry in entries if entry["status"] != "approved"]
        eligible_values = {_normalise_value(entry["value"]) for entry in eligible}

        suggested = None
        reason = None
        tie = False
        if eligible:
            leader = eligible[0]
            rivals = [e for e in eligible[1:] if _normalise_value(e["value"]) != _normalise_value(leader["value"])]
            if rivals and precedence_key(rivals[0]) == precedence_key(leader):
                tie = True
                reason = "These sources have the same authority, place and date, so the rules cannot choose."
            else:
                suggested = leader["provision_id"]
                reason = _why_first(leader, rivals[0]) if rivals else "Only approved source on this topic."

        fingerprint = _fingerprint(eligible)
        # The newest decision made on exactly these sources applies. If the sources
        # changed since (new input, approval, retirement), fall back to the newest
        # decision overall so the UI can show it as reopened.
        past = history.get(key, [])
        decision = next((d for d in past if d["fingerprint"] == fingerprint), past[0] if past else None)
        if len(eligible_values) < 2:
            # Approved sources agree; only drafts or sources in review disagree.
            state_name = "watch"
        elif decision is None:
            state_name = "needs_decision"
        elif decision["fingerprint"] != fingerprint:
            state_name = "reopened"
        elif decision["next_step"] == "apply":
            state_name = "resolved"
        else:
            state_name = decision["next_step"]  # request_update / escalate stay open

        applied = None
        if state_name == "resolved":
            applied = decision["chosen_provision_id"]
        conflicts.append(
            {
                "topic": key,
                "topic_label": entries[0]["topic_label"],
                "state": state_name,
                "suggested_provision_id": suggested,
                "suggestion_reason": reason,
                "tie": tie,
                "applied_provision_id": applied,
                "positions": [
                    {
                        "provision_id": entry["provision_id"],
                        "value": entry["value"],
                        "statement": entry["statement"],
                        "section": entry["section"],
                        "eligible": entry["status"] == "approved",
                        "rank": (eligible.index(entry) + 1) if entry in eligible else None,
                        "source": _source_brief(entry),
                    }
                    for entry in eligible + sorted(pending, key=precedence_key)
                ],
                "decision": (
                    {
                        "id": decision["id"],
                        "chosen_provision_id": decision["chosen_provision_id"],
                        "next_step": decision["next_step"],
                        "reason": decision["reason"],
                        "decided_by": names.get(decision["decided_by"]),
                        "decided_at": decision["decided_at"],
                        "current": decision["fingerprint"] == fingerprint,
                    }
                    if decision
                    else None
                ),
            }
        )
    order = {"reopened": 0, "needs_decision": 1, "escalate": 2, "request_update": 3, "watch": 4, "resolved": 5}
    conflicts.sort(key=lambda item: (order.get(item["state"], 9), item["topic_label"].lower()))
    return conflicts


def _open(conflicts: list[dict]) -> list[dict]:
    return [c for c in conflicts if c["state"] in ("needs_decision", "reopened")]


# --------------------------------------------------------------------- schemas


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _date(value: str | None) -> str | None:
    if value in (None, ""):
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d").date().isoformat()
    except ValueError as error:
        raise ValueError("Use a date like 2026-12-17.") from error


class ProvisionIn(_Strict):
    topic_label: str = Field(min_length=3, max_length=160)
    value: str = Field(min_length=1, max_length=120)
    statement: str = Field(default="", max_length=3000)
    section: str = Field(default="", max_length=80)


class SourceIn(_Strict):
    title: str = Field(min_length=3, max_length=200)
    authority: Authority
    category: str = Field(default="", max_length=80)
    jurisdiction: str = Field(default="", max_length=120)
    specificity: Specificity
    version: str = Field(default="", max_length=80)
    effective_date: str | None = None
    review_due: str | None = None
    summary: str = Field(default="", max_length=2000)
    content: str = Field(default="", max_length=200_000)
    citation: str = Field(default="", max_length=500)
    status: Literal["draft", "in_review"] = "in_review"
    provisions: list[ProvisionIn] = Field(default_factory=list, max_length=200)

    @field_validator("effective_date", "review_due")
    @classmethod
    def _dates(cls, value: str | None) -> str | None:
        return _date(value)


class SourceUpdate(_Strict):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    category: str | None = Field(default=None, max_length=80)
    jurisdiction: str | None = Field(default=None, max_length=120)
    version: str | None = Field(default=None, max_length=80)
    effective_date: str | None = None
    review_due: str | None = None
    summary: str | None = Field(default=None, max_length=2000)
    content: str | None = Field(default=None, max_length=200_000)
    citation: str | None = Field(default=None, max_length=500)
    status: SourceStatus | None = None

    @field_validator("effective_date", "review_due")
    @classmethod
    def _dates(cls, value: str | None) -> str | None:
        return _date(value)


class DecisionIn(_Strict):
    next_step: NextStep
    chosen_provision_id: str | None = None
    reason: str = Field(min_length=5, max_length=3000)


# ------------------------------------------------------------------- helpers


def _source_row(connection: Connection, source_id: str) -> dict:
    row = connection.execute(
        select(knowledge_sources).where(knowledge_sources.c.id == source_id)
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Source not found")
    return dict(row)


def _public_source(connection: Connection, row: dict, *, full: bool = False) -> dict:
    names = accounts.people(connection, [row["created_by"], row["approved_by"]])
    item = {
        **{key: value for key, value in row.items() if key not in ("content", "is_example")},
        "is_example": row["is_example"] == "1",
        "authority_label": AUTHORITY_LABEL.get(row["authority"], row["authority"]),
        "created_by": names.get(row["created_by"]),
        "approved_by": names.get(row["approved_by"]),
        "review_overdue": bool(
            row["review_due"]
            and row["status"] == "approved"
            and row["review_due"] < datetime.now(timezone.utc).date().isoformat()
        ),
    }
    if full:
        item["content"] = row["content"]
    return item


def _insert_provisions(connection: Connection, source_id: str, provisions: list[ProvisionIn], user_id: str | None) -> None:
    for provision in provisions:
        key = topic_key(provision.topic_label)
        if not key:
            raise HTTPException(status_code=422, detail="Each provision needs a topic with letters or numbers.")
        connection.execute(
            insert(knowledge_provisions).values(
                id=str(uuid4()),
                source_id=source_id,
                topic=key,
                topic_label=provision.topic_label,
                value=provision.value,
                statement=provision.statement,
                section=provision.section,
                created_by=user_id,
                created_at=_now(),
            )
        )


def _impact(connection: Connection, before: list[dict], topics: set[str] | None = None) -> list[dict]:
    """Conflicts that this change opened or reopened, so the UI can ask about them."""
    previous = {c["topic"]: c["state"] for c in before}
    after = _conflicts(connection)
    changed = []
    for conflict in after:
        if topics is not None and conflict["topic"] not in topics:
            continue
        was = previous.get(conflict["topic"])
        if conflict["state"] in ("needs_decision", "reopened", "watch") and was != conflict["state"]:
            changed.append(conflict)
    return changed


# -------------------------------------------------------------------- routes


@router.get("/precedence")
def precedence_rules(_: dict = Depends(require_user)) -> dict:
    return {
        "authority": [
            {"key": key, "label": AUTHORITY_LABEL[key], "rank": rank}
            for key, rank in sorted(AUTHORITY_RANK.items(), key=lambda item: item[1])
        ],
        "specificity": [
            {"key": key, "rank": rank}
            for key, rank in sorted(SPECIFICITY_RANK.items(), key=lambda item: item[1])
        ],
        "rules": [
            "Only approved sources can decide. Drafts and sources in review are shown but never applied.",
            "Higher authority wins: law and regulation, then approved local methods, then engineering standards, then project reports.",
            "With the same authority, the more specific place wins: site, city, regional, national, then international.",
            "With the same authority and place, the newer effective date wins.",
            "A person confirms every disagreement. New or changed sources reopen earlier decisions.",
        ],
    }


@router.get("/sources")
def list_sources(_: dict = Depends(require_user)) -> dict:
    with _engine().connect() as connection:
        rows = connection.execute(
            select(knowledge_sources).order_by(knowledge_sources.c.updated_at.desc())
        ).mappings().all()
        provision_counts: dict[str, int] = {}
        for (source_id,) in connection.execute(select(knowledge_provisions.c.source_id)):
            provision_counts[source_id] = provision_counts.get(source_id, 0) + 1
        conflicts = _conflicts(connection)
        open_by_source: dict[str, int] = {}
        for conflict in _open(conflicts):
            for position in conflict["positions"]:
                source_id = position["source"]["id"]
                open_by_source[source_id] = open_by_source.get(source_id, 0) + 1
        sources = []
        for row in rows:
            item = _public_source(connection, dict(row))
            item["provision_count"] = provision_counts.get(row["id"], 0)
            item["open_conflicts"] = open_by_source.get(row["id"], 0)
            sources.append(item)
        return {
            "sources": sources,
            "summary": {
                "total": len(sources),
                "approved": sum(1 for s in sources if s["status"] == "approved"),
                "in_review": sum(1 for s in sources if s["status"] in ("in_review", "draft")),
                "review_overdue": sum(1 for s in sources if s["review_overdue"]),
                "categories": len({s["authority"] for s in sources}),
                "open_conflicts": len(_open(conflicts)),
            },
        }


@router.post("/sources", status_code=201)
def create_source(payload: SourceIn, user: dict = Depends(require_user)) -> dict:
    with _engine().begin() as connection:
        before = _conflicts(connection)
        source_id = str(uuid4())
        now = _now()
        values = payload.model_dump(exclude={"provisions"})
        connection.execute(
            insert(knowledge_sources).values(
                id=source_id, **values, is_example="0", created_by=user["id"], created_at=now, updated_at=now
            )
        )
        _insert_provisions(connection, source_id, payload.provisions, user["id"])
        topics = {topic_key(p.topic_label) for p in payload.provisions}
        return {
            "source": _public_source(connection, _source_row(connection, source_id), full=True),
            "affected_conflicts": _impact(connection, before, topics),
        }


@router.get("/sources/{source_id}")
def get_source(source_id: str, _: dict = Depends(require_user)) -> dict:
    with _engine().connect() as connection:
        source = _public_source(connection, _source_row(connection, source_id), full=True)
        provisions = [
            dict(row)
            for row in connection.execute(
                select(knowledge_provisions)
                .where(knowledge_provisions.c.source_id == source_id)
                .order_by(knowledge_provisions.c.section, knowledge_provisions.c.topic_label)
            ).mappings()
        ]
        conflicts = [
            conflict
            for conflict in _conflicts(connection)
            if any(position["source"]["id"] == source_id for position in conflict["positions"])
        ]
        return {"source": source, "provisions": provisions, "conflicts": conflicts}


@router.patch("/sources/{source_id}")
def update_source(source_id: str, payload: SourceUpdate, user: dict = Depends(require_user)) -> dict:
    with _engine().begin() as connection:
        row = _source_row(connection, source_id)
        own = row["created_by"] == user["id"]
        changes = payload.model_dump(exclude_unset=True)
        status = changes.get("status")
        if not own:
            _require_reviewer(user)
        if status is not None and status != row["status"]:
            if status in ("approved", "retired"):
                _require_reviewer(user)
            if status == "approved" and own and not accounts.is_admin(user):
                raise HTTPException(
                    status_code=403,
                    detail="You can't approve a source you added. Ask another reviewer to check it.",
                )
        if row["status"] == "approved" and status is None and any(
            key in changes for key in ("content", "version", "effective_date", "jurisdiction")
        ):
            # Editing an approved source's substance sends it back for review.
            changes["status"] = status = "in_review"
        before = _conflicts(connection)
        values = {key: value for key, value in changes.items()}
        values["updated_at"] = _now()
        if status == "approved" and row["status"] != "approved":
            values.update(approved_by=user["id"], approved_at=_now())
        connection.execute(update(knowledge_sources).where(knowledge_sources.c.id == source_id).values(**values))
        topics = {
            topic
            for (topic,) in connection.execute(
                select(knowledge_provisions.c.topic).where(knowledge_provisions.c.source_id == source_id)
            )
        }
        return {
            "source": _public_source(connection, _source_row(connection, source_id), full=True),
            "affected_conflicts": _impact(connection, before, topics),
        }


@router.post("/sources/{source_id}/provisions", status_code=201)
def add_provisions(source_id: str, payload: list[ProvisionIn], user: dict = Depends(require_user)) -> dict:
    if not payload:
        raise HTTPException(status_code=422, detail="Add at least one provision.")
    with _engine().begin() as connection:
        row = _source_row(connection, source_id)
        if row["created_by"] != user["id"]:
            _require_reviewer(user)
        before = _conflicts(connection)
        _insert_provisions(connection, source_id, payload, user["id"])
        connection.execute(
            update(knowledge_sources).where(knowledge_sources.c.id == source_id).values(updated_at=_now())
        )
        return {"affected_conflicts": _impact(connection, before, {topic_key(p.topic_label) for p in payload})}


@router.delete("/provisions/{provision_id}", status_code=204)
def delete_provision(provision_id: str, user: dict = Depends(require_user)) -> None:
    with _engine().begin() as connection:
        row = connection.execute(
            select(knowledge_provisions).where(knowledge_provisions.c.id == provision_id)
        ).mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Provision not found")
        if row["created_by"] != user["id"]:
            _require_reviewer(user)
        connection.execute(delete(knowledge_provisions).where(knowledge_provisions.c.id == provision_id))


@router.get("/conflicts")
def list_conflicts(_: dict = Depends(require_user)) -> list[dict]:
    with _engine().connect() as connection:
        return _conflicts(connection)


@router.get("/conflicts/{topic}")
def get_conflict(topic: str, _: dict = Depends(require_user)) -> dict:
    with _engine().connect() as connection:
        found = _conflicts(connection, topic)
        if not found:
            raise HTTPException(status_code=404, detail="These sources no longer disagree on this topic.")
        history = connection.execute(
            select(knowledge_decisions)
            .where(knowledge_decisions.c.topic == topic)
            .order_by(knowledge_decisions.c.decided_at.desc())
        ).mappings().all()
        names = accounts.people(connection, [row["decided_by"] for row in history])
        return {
            **found[0],
            "history": [{**dict(row), "decided_by": names.get(row["decided_by"])} for row in history],
        }


@router.post("/conflicts/{topic}/decision", status_code=201)
def decide_conflict(topic: str, payload: DecisionIn, user: dict = Depends(require_user)) -> dict:
    _require_reviewer(user)
    with _engine().begin() as connection:
        found = _conflicts(connection, topic)
        if not found:
            raise HTTPException(status_code=404, detail="These sources no longer disagree on this topic.")
        conflict = found[0]
        eligible = {p["provision_id"] for p in conflict["positions"] if p["eligible"]}
        if payload.next_step == "apply":
            if payload.chosen_provision_id not in eligible:
                raise HTTPException(
                    status_code=422,
                    detail="Choose one of the approved sources to apply. Drafts and sources in review cannot decide.",
                )
        elif payload.chosen_provision_id is not None and payload.chosen_provision_id not in eligible:
            raise HTTPException(status_code=422, detail="That provision is not an approved position on this topic.")
        eligible_entries = [
            {"provision_id": p["provision_id"], "value": p["value"]} for p in conflict["positions"] if p["eligible"]
        ]
        connection.execute(
            insert(knowledge_decisions).values(
                id=str(uuid4()),
                topic=topic,
                chosen_provision_id=payload.chosen_provision_id,
                next_step=payload.next_step,
                reason=payload.reason,
                fingerprint=_fingerprint(eligible_entries),
                decided_by=user["id"],
                decided_at=_now(),
            )
        )
        return _conflicts(connection, topic)[0]


# ------------------------------------------------------------------ examples

_EXAMPLE_NOTE = (
    "Example source created by TRAFFIX for demonstration. Replace it with the approved "
    "document before relying on it."
)
_EXAMPLES = [
    {
        "title": "Harare intersection survey guide (example)",
        "authority": "local_method",
        "category": "Project methodology",
        "jurisdiction": "Harare",
        "specificity": "city",
        "version": "v1.3",
        "effective_date": "2026-11-20",
        "review_due": "2027-05-20",
        "status": "approved",
        "summary": "How TRAFFIX field monitors plan and record intersection surveys in Harare.",
        "provisions": [
            ("Minimum survey length per peak", "2 hours", "Record at least two hours covering each peak.", "3.1"),
            ("Camera height above road", "6 m", "Mount cameras at least six metres above the carriageway.", "4.2"),
        ],
    },
    {
        "title": "Nelson Mandela Ave pilot report (example)",
        "authority": "project_report",
        "category": "Approved report",
        "jurisdiction": "Nelson Mandela Ave, Harare",
        "specificity": "site",
        "version": "v1.0",
        "effective_date": "2026-11-14",
        "review_due": "2027-11-14",
        "status": "approved",
        "summary": "Findings from the first TRAFFIX pilot survey.",
        "provisions": [
            ("Minimum survey length per peak", "1 hour", "One hour per peak was enough at this site.", "5.4"),
            ("Camera height above road", "6 m", "Cameras were mounted at six metres.", "2.1"),
        ],
    },
    {
        "title": "TRAFFIX signal timing assumptions (example)",
        "authority": "project_report",
        "category": "Project document",
        "jurisdiction": "TRAFFIX pilot",
        "specificity": "city",
        "version": "Draft v0.4",
        "effective_date": "2026-12-06",
        "review_due": None,
        "status": "in_review",
        "summary": "Working assumptions for signal timing models. Not yet approved.",
        "provisions": [
            ("Camera height above road", "4 m", "Lower mounts are acceptable for timing studies.", "1.3"),
        ],
    },
]


@router.post("/examples", status_code=201)
def load_examples(user: dict = Depends(accounts.require_admin)) -> dict:
    """Add clearly labelled example sources so a new install can see how precedence works."""
    with _engine().begin() as connection:
        existing = connection.execute(
            select(knowledge_sources.c.id).where(knowledge_sources.c.is_example == "1").limit(1)
        ).first()
        if existing:
            raise HTTPException(status_code=409, detail="Example sources are already loaded.")
        now = _now()
        for example in _EXAMPLES:
            source_id = str(uuid4())
            fields = {key: value for key, value in example.items() if key != "provisions"}
            content = (
                f"{_EXAMPLE_NOTE}\n\n{fields['summary']}\n\n"
                + "\n\n".join(f"Section {section}. {statement}" for _, _, statement, section in example["provisions"])
            )
            connection.execute(
                insert(knowledge_sources).values(
                    id=source_id,
                    **fields,
                    content=content,
                    citation="",
                    is_example="1",
                    created_by=user["id"],
                    created_at=now,
                    updated_at=now,
                    approved_by=user["id"] if fields["status"] == "approved" else None,
                    approved_at=now if fields["status"] == "approved" else None,
                )
            )
            _insert_provisions(
                connection,
                source_id,
                [
                    ProvisionIn(topic_label=label, value=value, statement=statement, section=section)
                    for label, value, statement, section in example["provisions"]
                ],
                user["id"],
            )
        return {"loaded": len(_EXAMPLES), "open_conflicts": len(_open(_conflicts(connection)))}
