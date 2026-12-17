from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from backend.app import main


def _isolated_client(tmp_path, monkeypatch, name="mvp-test.db"):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / name).as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")
    return test_engine


def test_complete_mvp_workflow(tmp_path, monkeypatch, sign_in):
    test_engine = _isolated_client(tmp_path, monkeypatch)

    def completed_analysis(job_id, _path):
        main._set_job(
            job_id,
            "completed",
            progress=1,
            result={
                "unique_tracks_by_class": {"car": 12, "bus": 3},
                "mean_confidence_by_class": {"car": 0.82, "bus": 0.76},
                "timeline": {"bin_seconds": 60, "bins": [{"car": 12, "bus": 3}]},
                "model": {"file": "test.pt", "tracker": "ByteTrack"},
                "measurement_note": "Test analysis",
            },
        )

    monkeypatch.setattr(main, "_analyze_video", completed_analysis)

    with TestClient(main.app) as client:
        sign_in(client)

        project = client.post(
            "/api/v1/projects",
            json={
                "name": "Harare peak assessment",
                "description": "MVP workflow",
                "client": "Demo",
                "location": {"city": "Harare", "province": "Harare", "country": "Zimbabwe"},
            },
        )
        assert project.status_code == 201
        project_id = project.json()["id"]

        intersection = client.post(
            "/api/v1/intersections",
            json={
                "project_id": project_id,
                "name": "Samora Machel and Second Street",
                "intersection_type": "signalised_four_leg",
                "latitude": -17.82,
                "longitude": 31.05,
                "approach_count": 4,
            },
        )
        assert intersection.status_code == 201
        intersection_id = intersection.json()["id"]

        geometry = client.post(
            f"/api/v1/intersections/{intersection_id}/geometry",
            json={
                "version": 1,
                "source": "engineer_verified",
                "units": "metres",
                "approaches": [
                    {"id": "N", "lane_count": 2, "width": 7.0, "allowed_movements": ["left", "straight", "right"]},
                    {"id": "S", "lane_count": 2, "width": 7.0, "allowed_movements": ["left", "straight", "right"]},
                    {"id": "E", "lane_count": 1, "width": 3.5, "allowed_movements": ["left", "straight", "right"]},
                    {"id": "W", "lane_count": 1, "width": 3.5, "allowed_movements": ["left", "straight", "right"]},
                ],
                "pedestrian_crossings": [{"id": "north"}],
                "signalised": True,
                "available_width": 30,
            },
        )
        assert geometry.status_code == 201
        geometry_id = geometry.json()["geometry_id"]

        uploaded = client.post(
            f"/api/v1/intersections/{intersection_id}/videos",
            files={"file": ("clip.mp4", b"video-data", "video/mp4")},
            data={"source": "smartphone", "camera_direction": "north"},
        )
        assert uploaded.status_code == 201
        video_id = uploaded.json()["video_id"]

        started = client.post(f"/api/v1/videos/{video_id}/analyse")
        assert started.status_code == 202
        job = client.get(f"/api/v1/jobs/{started.json()['job_id']}").json()
        assert job["status"] == "completed"

        observations = client.post(
            f"/api/v1/intersections/{intersection_id}/observations",
            json={"video_id": video_id, "interval_minutes": 15},
        )
        assert observations.status_code == 201
        dataset_id = observations.json()["dataset_id"]

        alternatives = client.post(
            f"/api/v1/intersections/{intersection_id}/alternatives",
            json={
                "baseline_geometry_id": geometry_id,
                "traffic_dataset_id": dataset_id,
                "strategies": ["signal_optimisation", "lane_reconfiguration", "geometric_improvement"],
                "count": 3,
            },
        )
        assert alternatives.status_code == 201
        assert len(alternatives.json()["alternatives"]) == 3

        baseline = client.post(
            f"/api/v1/intersections/{intersection_id}/baseline-simulate",
            json={
                "geometry_id": geometry_id,
                "traffic_dataset_id": dataset_id,
                "simulation_duration_seconds": 3600,
                "warmup_seconds": 300,
                "random_seed": 42,
                "simulation_engine": "sumo",
            },
        )
        assert baseline.status_code == 201
        assert baseline.json()["engine"] == "local_mvp"

        for alternative in alternatives.json()["alternatives"]:
            response = client.post(
                f"/api/v1/alternatives/{alternative['id']}/simulate",
                json={
                    "traffic_dataset_id": dataset_id,
                    "simulation_duration_seconds": 3600,
                    "warmup_seconds": 300,
                    "random_seed": 42,
                    "simulation_engine": "sumo",
                },
            )
            assert response.status_code == 201

        comparison = client.get(f"/api/v1/intersections/{intersection_id}/comparison")
        assert comparison.status_code == 200
        assert comparison.json()["baseline"]["scenario"] == "baseline"
        assert len(comparison.json()["alternatives"]) == 3

        report = client.post(
            "/api/v1/reports",
            json={
                "intersection_id": intersection_id,
                "report_type": "comparative_engineering",
                "include": {"geometry": True, "traffic_counts": True, "alternatives": True},
                "format": "pdf",
            },
        )
        assert report.status_code == 201
        report_id = report.json()["id"]
        download = client.get(f"/api/v1/reports/{report_id}/download")
        assert download.status_code == 200
        assert download.headers["content-type"].startswith("application/pdf")

    test_engine.dispose()
