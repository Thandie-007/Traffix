from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from backend.app import main


def test_survey_video_upload_and_invalid_video(tmp_path, monkeypatch, sign_in):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'traffix-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")

    with TestClient(main.app) as client:

        sign_in(client)
        created = client.post(
            "/api/surveys",
            json={
                "name": "Morning peak",
                "intersection": "Samora Machel and Second Street",
                "location": "Harare, Zimbabwe",
                "camera_position": "North-west corner",
            },
        )
        assert created.status_code == 201
        survey = created.json()
        assert survey["location"] == "Harare, Zimbabwe"

        invalid = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("notes.txt", b"not a video", "text/plain")},
        )
        assert invalid.status_code == 415

        uploaded = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("intersection.mp4", b"video-data", "video/mp4")},
        )
        assert uploaded.status_code == 201
        assert uploaded.json()["size_bytes"] == len(b"video-data")

        listed = client.get("/api/surveys")
        assert listed.status_code == 200
        assert listed.json()[0]["location"] == "Harare, Zimbabwe"
        assert listed.json()[0]["videos"][0]["filename"] == "intersection.mp4"

    test_engine.dispose()


def test_analysis_job_surfaces_missing_model(tmp_path, monkeypatch, sign_in):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'analysis-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")
    monkeypatch.setattr(main, "MODEL_DIR", tmp_path / "models")
    monkeypatch.delenv("TRAFFIX_MODEL_PATH", raising=False)

    with TestClient(main.app) as client:

        sign_in(client)
        survey = client.post(
            "/api/surveys",
            json={"name": "Test survey", "intersection": "Test junction"},
        ).json()
        video = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("sample.mp4", b"data", "video/mp4")},
        ).json()
        started = client.post(f"/api/videos/{video['id']}/analyze")
        assert started.status_code == 202
        job = client.get(f"/api/jobs/{started.json()['id']}").json()

    assert job["status"] == "failed"
    assert "TRAFFIX_MODEL_PATH" in job["error"]
    test_engine.dispose()


def _isolated_client(tmp_path, monkeypatch, name="extra-test.db"):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / name).as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")
    monkeypatch.setattr(main, "MODEL_DIR", tmp_path / "models")
    monkeypatch.setattr(main, "DETECTIONS_DIR", tmp_path / "detections")
    monkeypatch.delenv("TRAFFIX_MODEL_PATH", raising=False)
    return test_engine


def test_video_playback_and_delete(tmp_path, monkeypatch, sign_in):
    test_engine = _isolated_client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)
        survey = client.post(
            "/api/surveys",
            json={"name": "  Evening peak  ", "intersection": "Test junction"},
        ).json()
        assert survey["name"] == "Evening peak"
        video = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("clip.mp4", b"abc", "video/mp4")},
        ).json()

        served = client.get(f"/api/videos/{video['id']}/file")
        assert served.status_code == 200
        assert served.content == b"abc"
        assert served.headers["content-type"] == "video/mp4"

        assert client.delete(f"/api/videos/{video['id']}").status_code == 204
        assert client.get(f"/api/videos/{video['id']}/file").status_code == 404
        assert list((tmp_path / "raw-videos").iterdir()) == []

        assert client.delete(f"/api/surveys/{survey['id']}").status_code == 204
        assert client.get("/api/surveys").json() == []
    test_engine.dispose()


def test_active_job_blocks_duplicate_analysis_and_delete(tmp_path, monkeypatch, sign_in):
    test_engine = _isolated_client(tmp_path, monkeypatch)
    monkeypatch.setattr(main, "_analyze_video", lambda job_id, path: None)
    with TestClient(main.app) as client:
        sign_in(client)
        survey = client.post(
            "/api/surveys", json={"name": "Queue", "intersection": "Junction"}
        ).json()
        video = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("clip.mp4", b"abc", "video/mp4")},
        ).json()
        assert client.post(f"/api/videos/{video['id']}/analyze").status_code == 202
        assert client.post(f"/api/videos/{video['id']}/analyze").status_code == 409
        assert client.delete(f"/api/videos/{video['id']}").status_code == 409
        assert client.delete(f"/api/surveys/{survey['id']}").status_code == 409
    # A restart marks interrupted jobs as failed so they can be retried.
    with TestClient(main.app) as client:
        sign_in(client)
        job = client.get("/api/surveys").json()[0]["videos"][0]["latest_job"]
        assert job["status"] == "failed"
        assert "restarted" in job["error"]
    test_engine.dispose()


def test_vision_model_status_reports_missing_weights(tmp_path, monkeypatch, sign_in):
    test_engine = _isolated_client(tmp_path, monkeypatch)
    with TestClient(main.app) as client:
        sign_in(client)
        status = client.get("/api/models/vision").json()
    assert status["ready"] is False
    assert status["model_file"] is None
    assert "TRAFFIX_MODEL_PATH" in status["problem"]
    assert status["settings"]["confidence"] == 0.35

    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "traffic.pt").write_bytes(b"weights")
    with TestClient(main.app) as client:
        sign_in(client)
        status = client.get("/api/models/vision").json()
    assert status["model_file"] == "traffic.pt"
    assert status["model_source"] == "storage/models"
    test_engine.dispose()


def test_image_size_defaults_to_auto_and_accepts_fixed_values(monkeypatch):
    monkeypatch.delenv("TRAFFIX_IMAGE_SIZE", raising=False)
    assert main._analysis_settings()["image_size"] == "auto"
    monkeypatch.setenv("TRAFFIX_IMAGE_SIZE", "AUTO")
    assert main._image_size_setting() == "auto"
    monkeypatch.setenv("TRAFFIX_IMAGE_SIZE", "960")
    assert main._image_size_setting() == 960
    monkeypatch.setenv("TRAFFIX_IMAGE_SIZE", "5000")
    assert main._image_size_setting() == 1920
    monkeypatch.setenv("TRAFFIX_IMAGE_SIZE", "big")
    assert main._image_size_setting() == "auto"


def test_auto_image_size_follows_video_resolution():
    resolve = main._resolve_image_size
    assert resolve("auto", 960, 540) == 1280  # small video: upscaled to the floor
    assert resolve("auto", 1600, 900) == 1600
    assert resolve("auto", 1080, 1920) == 1920  # portrait uses the long side
    assert resolve("auto", 1900, 1000) == 1920  # rounded up to a multiple of 32
    assert resolve("auto", 3840, 2160) == 1920  # 4K capped for CPU cost
    assert resolve(960, 3840, 2160) == 960  # a fixed size always wins


def test_detections_keep_counted_tracks_and_are_served_then_removed(tmp_path, monkeypatch, sign_in):
    test_engine = _isolated_client(tmp_path, monkeypatch, "detections-test.db")
    with TestClient(main.app) as client:
        sign_in(client)
        survey = client.post(
            "/api/surveys", json={"name": "Overlay", "intersection": "Test junction"}
        ).json()
        video = client.post(
            f"/api/surveys/{survey['id']}/videos",
            files={"file": ("clip.mp4", b"abc", "video/mp4")},
        ).json()
        job_id = "job-with-boxes"
        with test_engine.begin() as connection:
            connection.execute(
                main.insert(main.jobs).values(
                    id=job_id, video_id=video["id"], status="completed", progress=1,
                    created_at=main._now(), updated_at=main._now(),
                )
            )

        assert client.get(f"/api/jobs/{job_id}/detections").status_code == 404
        assert client.get("/api/jobs/missing/detections").status_code == 404

        saved = main._save_detections(
            job_id,
            width=200,
            height=100,
            sample_seconds=0.1,
            confirmed={7},
            labels={7: "car", 9: "truck"},
            first_seen={7: ("car", 0.0), 9: ("truck", 0.1)},
            counted_at={7: 0.2},
            hits={7: 3, 9: 1},
            confidence_sums={7: 2.1, 9: 0.4},
            frame_boxes=[
                (0.0, 0, [(7, 20.0, 10.0, 60.0, 50.0, 0.7)]),
                (0.1, 3, [(7, 30.0, 10.0, 70.0, 50.0, 0.7), (9, 0.0, 0.0, 400.0, 100.0, 0.4)]),
                (0.2, 6, [(9, 0.0, 0.0, 10.0, 10.0, 0.4)]),  # only an uncounted track
            ],
        )
        assert saved is True

        served = client.get(f"/api/jobs/{job_id}/detections")
        assert served.status_code == 200
        data = served.json()
        assert list(data["tracks"]) == ["7"]  # the short-lived truck is not drawn
        assert data["tracks"]["7"] == {
            "label": "car", "first_seen": 0.0, "counted_at": 0.2, "frames": 3, "confidence": 0.7,
        }
        assert [frame["frame"] for frame in data["frames"]] == [0, 3]
        assert data["frames"][0]["boxes"] == [[7, 0.1, 0.1, 0.3, 0.5, 0.7]]

        assert client.delete(f"/api/videos/{video['id']}").status_code == 204
        assert not (tmp_path / "detections" / f"{job_id}.json").exists()
    test_engine.dispose()


def test_timeline_buckets_tracks_by_first_appearance():
    timeline = main._timeline(
        {1: ("car", 1.0), 2: ("car", 7.0), 3: ("bus", 12.0)}, duration=20
    )
    assert timeline["bin_seconds"] == 5
    assert timeline["bins"][0] == {"car": 1}
    assert timeline["bins"][1] == {"car": 1}
    assert timeline["bins"][2] == {"bus": 1}
    assert main._timeline({}, None) == {"bin_seconds": None, "bins": []}


def test_blank_survey_names_are_rejected_and_values_trimmed(tmp_path, monkeypatch, sign_in):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'blank-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")

    with TestClient(main.app) as client:

        sign_in(client)
        blank = client.post("/api/surveys", json={"name": "   ", "intersection": "   "})
        assert blank.status_code == 422
        padded = client.post(
            "/api/surveys", json={"name": "  Evening peak  ", "intersection": " Main St "}
        )
        assert padded.status_code == 201
        assert padded.json()["name"] == "Evening peak"
        assert padded.json()["intersection"] == "Main St"

    test_engine.dispose()
