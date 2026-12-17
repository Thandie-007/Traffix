from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from backend.app import knowledge, main


def _client(tmp_path, monkeypatch):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'knowledge-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    return test_engine


def _source(title, authority, specificity, value, *, date="2026-01-01", status="in_review", topic="Minimum survey length"):
    return {
        "title": title,
        "authority": authority,
        "specificity": specificity,
        "jurisdiction": specificity.title(),
        "version": "v1",
        "effective_date": date,
        "status": status,
        "content": f"Full text of {title}.",
        "provisions": [{"topic_label": topic, "value": value, "statement": f"{title} says {value}."}],
    }


def _approve(client, source_id):
    response = client.patch(f"/api/knowledge/sources/{source_id}", json={"status": "approved"})
    assert response.status_code == 200, response.text
    return response.json()


def test_precedence_key_orders_authority_then_place_then_date():
    def src(authority, specificity, date):
        return {"authority": authority, "specificity": specificity, "effective_date": date}

    ordered = sorted(
        [
            src("standard", "site", "2026-06-01"),
            src("regulation", "international", "2020-01-01"),
            src("local_method", "national", "2026-01-01"),
            src("local_method", "city", "2025-01-01"),
            src("local_method", "city", "2026-01-01"),
            src("local_method", "city", None),
        ],
        key=knowledge.precedence_key,
    )
    assert [(s["authority"], s["specificity"], s["effective_date"]) for s in ordered] == [
        ("regulation", "international", "2020-01-01"),
        ("local_method", "city", "2026-01-01"),
        ("local_method", "city", "2025-01-01"),
        ("local_method", "city", None),
        ("local_method", "national", "2026-01-01"),
        ("standard", "site", "2026-06-01"),
    ]
    assert knowledge.topic_key("  Minimum Survey-length ") == "minimum_survey_length"


def test_conflicts_suggest_precedence_need_a_person_and_reopen_on_new_input(tmp_path, monkeypatch, sign_in):
    test_engine = _client(tmp_path, monkeypatch)
    with TestClient(main.app) as owner, TestClient(main.app) as reviewer:
        sign_in(owner)  # first account: administrator
        sign_in(reviewer, email="rudo@example.com", first_names="Rudo", role="reviewer")

        guide = reviewer.post(
            "/api/knowledge/sources", json=_source("City guide", "local_method", "city", "2 hours")
        ).json()
        assert guide["affected_conflicts"] == []
        report = reviewer.post(
            "/api/knowledge/sources", json=_source("Site report", "project_report", "site", "1 hour")
        ).json()
        # Neither is approved yet, so nothing can be decided, but the disagreement is visible.
        assert [c["state"] for c in report["affected_conflicts"]] == ["watch"]

        # Reviewers cannot approve their own sources; an administrator can approve anyone's.
        own = reviewer.patch(f"/api/knowledge/sources/{guide['source']['id']}", json={"status": "approved"})
        assert own.status_code == 403
        _approve(owner, guide["source"]["id"])
        approved = _approve(owner, report["source"]["id"])
        assert [c["state"] for c in approved["affected_conflicts"]] == ["needs_decision"]

        conflict = reviewer.get("/api/knowledge/conflicts/minimum_survey_length").json()
        assert conflict["suggestion_reason"].startswith("Approved local method outranks project report")
        leader = next(p for p in conflict["positions"] if p["provision_id"] == conflict["suggested_provision_id"])
        assert leader["source"]["title"] == "City guide"
        assert leader["rank"] == 1

        listed = owner.get("/api/knowledge/sources").json()
        assert listed["summary"]["open_conflicts"] == 1
        assert all(source["open_conflicts"] == 1 for source in listed["sources"])

        # Field monitors cannot settle disagreements; drafts cannot be chosen to apply.
        bad = reviewer.post(
            "/api/knowledge/conflicts/minimum_survey_length/decision",
            json={"next_step": "apply", "chosen_provision_id": "nope", "reason": "Pick a missing one"},
        )
        assert bad.status_code == 422
        decided = reviewer.post(
            "/api/knowledge/conflicts/minimum_survey_length/decision",
            json={
                "next_step": "apply",
                "chosen_provision_id": conflict["suggested_provision_id"],
                "reason": "The city guide governs all Harare surveys.",
            },
        ).json()
        assert decided["state"] == "resolved"
        assert decided["applied_provision_id"] == conflict["suggested_provision_id"]
        assert decided["decision"]["decided_by"]["first_names"] == "Rudo"

        # New input on the same topic reopens the decision instead of being silently overruled.
        newer = reviewer.post(
            "/api/knowledge/sources",
            json=_source("Road Act", "regulation", "national", "3 hours", status="in_review"),
        ).json()
        assert [c["state"] for c in newer["affected_conflicts"]] == []  # still resolved: not approved
        reopened = _approve(owner, newer["source"]["id"])
        assert [c["state"] for c in reopened["affected_conflicts"]] == ["reopened"]
        conflict = owner.get("/api/knowledge/conflicts/minimum_survey_length").json()
        leader = next(p for p in conflict["positions"] if p["provision_id"] == conflict["suggested_provision_id"])
        assert leader["source"]["title"] == "Road Act"
        assert len(conflict["history"]) == 1

        escalated = owner.post(
            "/api/knowledge/conflicts/minimum_survey_length/decision",
            json={"next_step": "escalate", "reason": "Needs the city engineer to confirm."},
        ).json()
        assert escalated["state"] == "escalate"

        # Retiring the regulation takes it out of the comparison; the old decision applies again.
        owner.patch(f"/api/knowledge/sources/{newer['source']['id']}", json={"status": "retired"})
        assert owner.get("/api/knowledge/conflicts/minimum_survey_length").json()["state"] == "resolved"

        full = owner.get(f"/api/knowledge/sources/{guide['source']['id']}").json()
        assert full["source"]["content"] == "Full text of City guide."
        assert full["provisions"][0]["value"] == "2 hours"
        assert full["conflicts"][0]["topic"] == "minimum_survey_length"
    test_engine.dispose()


def test_equal_sources_are_a_tie_and_edits_to_approved_sources_need_review(tmp_path, monkeypatch, sign_in):
    test_engine = _client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)
        a = client.post("/api/knowledge/sources", json=_source("Standard A", "standard", "national", "50 km/h")).json()
        b = client.post("/api/knowledge/sources", json=_source("Standard B", "standard", "national", "60 km/h")).json()
        _approve(client, a["source"]["id"])
        _approve(client, b["source"]["id"])
        conflict = client.get("/api/knowledge/conflicts/minimum_survey_length").json()
        assert conflict["tie"] is True
        assert conflict["suggested_provision_id"] is None

        edited = client.patch(
            f"/api/knowledge/sources/{a['source']['id']}", json={"content": "Revised text"}
        ).json()
        assert edited["source"]["status"] == "in_review"
        assert client.get("/api/knowledge/conflicts/minimum_survey_length").json()["state"] == "watch"
        assert client.get("/api/knowledge/conflicts/unknown_topic").status_code == 404
    test_engine.dispose()


def test_examples_load_once_and_show_a_conflict(tmp_path, monkeypatch, sign_in):
    test_engine = _client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)
        loaded = client.post("/api/knowledge/examples")
        assert loaded.status_code == 201
        assert loaded.json() == {"loaded": 3, "open_conflicts": 1}
        assert client.post("/api/knowledge/examples").status_code == 409
        sources = client.get("/api/knowledge/sources").json()["sources"]
        assert all(source["is_example"] for source in sources)
        rules = client.get("/api/knowledge/precedence").json()
        assert [item["key"] for item in rules["authority"]] == ["regulation", "local_method", "standard", "project_report"]
    test_engine.dispose()
