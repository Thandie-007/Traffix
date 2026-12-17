from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from backend.app import main


def _client(tmp_path, monkeypatch):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'intelligence-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    return test_engine


def test_intelligence_data_hub_upload_version_and_quality(tmp_path, monkeypatch, sign_in):
    test_engine = _client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)

        dataset = client.post(
            "/api/intelligence/datasets",
            json={
                "name": "Zimbabwe road design references",
                "domain": "engineering",
                "description": "Verified technical references.",
            },
        )
        assert dataset.status_code == 201
        dataset_id = dataset.json()["id"]

        version = client.post(
            f"/api/intelligence/datasets/{dataset_id}/version",
            json={"version": "v1", "label": "Initial release"},
        )
        assert version.status_code == 201
        version_id = version.json()["id"]

        upload = client.post(
            "/api/intelligence/data/upload",
            data={
                "title": "Road Design Manual",
                "domain": "engineering",
                "source_type": "technical_standard",
                "jurisdiction": "Zimbabwe",
                "dataset_id": dataset_id,
            },
            files={"file": ("manual.pdf", b"technical-document", "application/pdf")},
        )
        assert upload.status_code == 201
        asset = upload.json()["asset"]
        assert asset["dataset_id"] == dataset_id
        assert asset["size_bytes"] == len(b"technical-document")

        quality = client.post(
            f"/api/intelligence/datasets/{dataset_id}/quality",
            json={
                "check_type": "source_verification",
                "dataset_version_id": version_id,
                "details": {"source": "original_document"},
            },
        )
        assert quality.status_code == 201
        quality_id = quality.json()["id"]

        review = client.patch(
            f"/api/intelligence/quality/{quality_id}",
            json={"status": "passed", "details": {"verified": True}},
        )
        assert review.status_code == 200
        assert review.json()["status"] == "passed"

        data = client.get("/api/intelligence/data")
        assert data.status_code == 200
        snapshot = data.json()
        assert snapshot["datasets"][0]["id"] == dataset_id
        assert snapshot["sources"][0]["jurisdiction"] == "Zimbabwe"
        assert snapshot["assets"][0]["filename"] == "manual.pdf"
        assert snapshot["quality_checks"][0]["status"] == "passed"

    test_engine.dispose()


def test_intelligence_upload_rejects_duplicate_file(tmp_path, monkeypatch, sign_in):
    test_engine = _client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)
        payload = {
            "title": "Local observation",
            "domain": "local",
            "source_type": "field_observation",
        }
        first = client.post(
            "/api/intelligence/data/upload",
            data=payload,
            files={"file": ("observation.txt", b"same-data", "text/plain")},
        )
        duplicate = client.post(
            "/api/intelligence/data/upload",
            data=payload,
            files={"file": ("copy.txt", b"same-data", "text/plain")},
        )
        assert first.status_code == 201
        assert duplicate.status_code == 409
        assert "already exists" in duplicate.json()["detail"]

    test_engine.dispose()
