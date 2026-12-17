import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from backend.app import main
from conftest import register


@pytest.fixture
def client(tmp_path, monkeypatch):
    test_engine = create_engine(
        f"sqlite:///{(tmp_path / 'accounts-test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", test_engine)
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "raw-videos")
    with TestClient(main.app) as test_client:
        yield test_client
    test_engine.dispose()


def other_client(client):
    """A second browser on the same API and database, with its own cookies."""
    return TestClient(main.app)


VALID = {
    "first_names": "Tendai",
    "surname": "Moyo",
    "email": "tendai@example.com",
    "phone": "",
    "role": "engineer",
    "password": "traffic123",
}


# ---------------------------------------------------------------- names


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("first_names", "   ", "First name(s) is required."),
        ("surname", "", "Surname is required."),
        ("first_names", "A" * 61, "60 characters or fewer"),
        ("surname", "Moyo2", "can only contain letters"),
        ("first_names", "Tendai!", "can only contain letters"),
        ("surname", "--", "can only contain letters"),
    ],
)
def test_invalid_names_are_rejected(client, field, value, message):
    response = client.post("/api/auth/register", json={**VALID, field: value})
    assert response.status_code == 422
    assert message in response.json()["detail"][0]["msg"]


@pytest.mark.parametrize(
    ("first_names", "surname"),
    [
        ("Mary-Jane", "O'Neil"),
        ("Tafadzwa Rufaro", "van der Merwe"),
        ("Zoë", "Ndlovu-Sibanda"),
        ("Chipo", "D’Souza"),
    ],
)
def test_real_world_names_are_accepted_and_kept_as_typed(client, first_names, surname):
    user = register(client, first_names=f"  {first_names}  ", surname=surname, email="n@example.com")
    assert user["first_names"] == first_names
    # Curly apostrophes are normalised; capitalisation is never changed.
    assert user["surname"] == surname.replace("’", "'")


def test_inner_spaces_are_collapsed(client):
    user = register(client, first_names="Tafadzwa    Rufaro", email="t@example.com")
    assert user["first_names"] == "Tafadzwa Rufaro"


@pytest.mark.parametrize("field", ["full_name", "name"])
def test_a_single_full_name_field_is_refused(client, field):
    payload = {key: value for key, value in VALID.items() if key not in ("first_names", "surname")}
    response = client.post("/api/auth/register", json={**payload, field: "Tendai Moyo"})
    assert response.status_code == 422
    messages = " ".join(item["msg"] for item in response.json()["detail"])
    assert f"Unknown field '{field}'" in messages
    assert "separate fields" in messages


def test_name_parts_stay_separate_when_read_back(client):
    created = register(client, first_names="Tafadzwa Rufaro", surname="van der Merwe", email="t@example.com")
    fetched = client.get(f"/api/users/{created['id']}").json()
    assert fetched["first_names"] == "Tafadzwa Rufaro"
    assert fetched["surname"] == "van der Merwe"
    assert fetched["display_name"] == "Tafadzwa Rufaro van der Merwe"
    assert fetched["initials"] == "TV"
    assert "full_name" not in fetched and "name" not in fetched
    # Each part can be edited on its own.
    patched = client.patch("/api/auth/me", json={"surname": "Moyo"}).json()
    assert (patched["first_names"], patched["surname"]) == ("Tafadzwa Rufaro", "Moyo")


# ------------------------------------------------------- email and phone


@pytest.mark.parametrize("email", ["", "not-an-email", "a@b", "two@@example.com"])
def test_invalid_email_is_rejected(client, email):
    assert client.post("/api/auth/register", json={**VALID, "email": email}).status_code == 422


@pytest.mark.parametrize("phone", ["12345", "phone 0771234567", "+1234567890123456"])
def test_invalid_phone_is_rejected(client, phone):
    assert client.post("/api/auth/register", json={**VALID, "phone": phone}).status_code == 422


def test_email_is_case_insensitive_and_unique(client):
    register(client, email="Tendai@Example.com")
    duplicate = other_client(client).post("/api/auth/register", json={**VALID, "email": "tendai@example.COM"})
    assert duplicate.status_code == 409


# ------------------------------------------------------ sign-in sessions


def test_first_account_is_admin_and_later_ones_cannot_self_promote(client):
    first = register(client, role="field_monitor")
    assert first["role"] == "admin"
    second = other_client(client).post(
        "/api/auth/register", json={**VALID, "email": "b@example.com", "role": "admin"}
    )
    assert second.status_code == 403


def test_status_profiles_login_logout_cycle(client):
    assert client.get("/api/auth/status").json() == {"has_users": False, "user": None}
    user = register(client)
    assert client.get("/api/auth/status").json()["user"]["id"] == user["id"]

    profiles = client.get("/api/auth/profiles").json()
    assert profiles[0]["display_name"] == "Tendai Moyo"
    assert "email" not in profiles[0] and "phone" not in profiles[0]

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/surveys").status_code == 401
    wrong = client.post("/api/auth/login", json={"user_id": user["id"], "password": "nope12345"})
    assert wrong.status_code == 401
    right = client.post("/api/auth/login", json={"user_id": user["id"], "password": "traffic123"})
    assert right.status_code == 200
    assert client.get("/api/surveys").status_code == 200


def test_repeated_wrong_passwords_are_throttled(client):
    user = register(client)
    client.post("/api/auth/logout")
    for _ in range(5):
        client.post("/api/auth/login", json={"user_id": user["id"], "password": "wrong1234"})
    blocked = client.post("/api/auth/login", json={"user_id": user["id"], "password": "traffic123"})
    assert blocked.status_code == 429


def test_weak_passwords_are_rejected(client):
    for password in ["short1", "lettersonly", "1234567890"]:
        assert client.post("/api/auth/register", json={**VALID, "password": password}).status_code == 422


def test_change_password_needs_the_current_one(client):
    register(client)
    bad = client.post("/api/auth/password", json={"current_password": "nope", "new_password": "newpass123"})
    assert bad.status_code == 400
    good = client.post("/api/auth/password", json={"current_password": "traffic123", "new_password": "newpass123"})
    assert good.status_code == 204


# ------------------------------------------------------------ resets


def test_admin_reset_code_flow(client):
    register(client, email="admin@example.com")  # first account: admin
    worker = other_client(client)
    member = register(worker, email="field@example.com", role="field_monitor")

    issued = client.post(f"/api/users/{member['id']}/reset-code").json()
    assert len(issued["code"]) == 9  # XXXX-XXXX

    reset = TestClient(main.app)
    wrong = reset.post("/api/auth/reset", json={"email": "field@example.com", "code": "AAAA-AAAA", "new_password": "fresh1234"})
    assert wrong.status_code == 400
    ok = reset.post(
        "/api/auth/reset",
        json={"email": "FIELD@example.com", "code": issued["code"].lower().replace("-", " "), "new_password": "fresh1234"},
    )
    assert ok.status_code == 204
    # Used codes do not work twice, and old sessions are signed out.
    again = reset.post("/api/auth/reset", json={"email": "field@example.com", "code": issued["code"], "new_password": "other1234"})
    assert again.status_code == 400
    assert worker.get("/api/auth/me").status_code == 401
    login = reset.post("/api/auth/login", json={"email": "field@example.com", "password": "fresh1234"})
    assert login.status_code == 200


def test_only_admins_issue_reset_codes(client):
    admin = register(client, email="admin@example.com")
    worker = other_client(client)
    register(worker, email="field@example.com", role="field_monitor")
    assert worker.post(f"/api/users/{admin['id']}/reset-code").status_code == 403


# ---------------------------------------------------------- user admin


def test_admin_manages_roles_and_cannot_remove_the_last_admin(client):
    admin = register(client, email="admin@example.com")
    member = register(other_client(client), email="field@example.com", role="field_monitor")

    promoted = client.patch(f"/api/users/{member['id']}", json={"role": "reviewer"})
    assert promoted.json()["role"] == "reviewer"
    assert client.patch(f"/api/users/{admin['id']}", json={"role": "engineer"}).status_code == 409
    assert client.patch(f"/api/users/{admin['id']}", json={"active": False}).status_code == 409

    switched_off = client.patch(f"/api/users/{member['id']}", json={"active": False})
    assert switched_off.json()["active"] is False
    login = TestClient(main.app).post("/api/auth/login", json={"email": "field@example.com", "password": "traffic123"})
    assert login.status_code == 403
    assert all(person["id"] != member["id"] for person in client.get("/api/auth/profiles").json())


def test_non_admins_cannot_change_roles_or_other_profiles(client):
    admin = register(client, email="admin@example.com")
    worker = other_client(client)
    member = register(worker, email="field@example.com", role="field_monitor")
    assert worker.patch(f"/api/users/{member['id']}", json={"role": "admin"}).status_code == 403
    assert worker.patch(f"/api/users/{admin['id']}", json={"surname": "Changed"}).status_code == 403
    # Other people's email and phone stay private.
    assert "email" not in worker.get(f"/api/users/{admin['id']}").json()


def test_admin_creates_any_role(client):
    register(client, email="admin@example.com")
    created = client.post("/api/users", json={**VALID, "email": "second-admin@example.com", "role": "admin"})
    assert created.status_code == 201
    assert created.json()["role_label"] == "Administrator"


# ------------------------------------------------------- who did what


def test_surveys_record_who_created_and_uploaded(client):
    user = register(client)
    survey = client.post("/api/surveys", json={"name": "Peak", "intersection": "Main St"}).json()
    assert survey["created_by"]["display_name"] == "Tendai Moyo"
    client.post(
        f"/api/surveys/{survey['id']}/videos",
        files={"file": ("clip.mp4", b"data", "video/mp4")},
    )
    listed = client.get("/api/surveys").json()[0]
    assert listed["created_by"]["id"] == user["id"]
    assert listed["videos"][0]["uploaded_by"]["initials"] == "TM"


def test_only_the_creator_or_an_admin_deletes_a_survey(client):
    register(client, email="admin@example.com")
    worker = other_client(client)
    register(worker, email="field@example.com", role="field_monitor")
    admins_survey = client.post("/api/surveys", json={"name": "Peak", "intersection": "Main St"}).json()
    assert worker.delete(f"/api/surveys/{admins_survey['id']}").status_code == 403
    own = worker.post("/api/surveys", json={"name": "Mine", "intersection": "Side St"}).json()
    assert worker.delete(f"/api/surveys/{own['id']}").status_code == 204
    assert client.delete(f"/api/surveys/{admins_survey['id']}").status_code == 204


def test_feedback_records_submitter_and_reviewer(client):
    register(client, email="admin@example.com", first_names="Rudo", surname="Chikore")
    field = other_client(client)
    register(field, email="field@example.com", role="field_monitor")
    reviewer = TestClient(main.app)
    register(reviewer, email="review@example.com", role="reviewer", first_names="Farai", surname="Dube")

    starters = client.get("/api/feedback").json()
    assert len(starters) == 5 and starters[0]["submitted_by"] is None  # shown as "Unassigned"

    created = field.post(
        "/api/feedback",
        json={"title": "Truck counted as bus", "original": "bus", "correction": "truck"},
    ).json()
    assert created["id"] == "FB-1049"
    assert created["submitted_by"]["display_name"] == "Tendai Moyo"

    assert field.patch(f"/api/feedback/{created['id']}", json={"status": "Approved"}).status_code == 403
    approved = reviewer.patch(f"/api/feedback/{created['id']}", json={"status": "Approved"}).json()
    assert approved["reviewed_by"]["display_name"] == "Farai Dube"

    own = reviewer.post("/api/feedback", json={"title": "Mine", "original": "a", "correction": "b"}).json()
    assert reviewer.patch(f"/api/feedback/{own['id']}", json={"status": "Approved"}).status_code == 403


def test_blank_feedback_is_rejected(client):
    register(client)
    blank = client.post("/api/feedback", json={"title": "   ", "original": " ", "correction": " "})
    assert blank.status_code == 422


def test_everything_except_sign_in_needs_a_session(client):
    for method, path in [
        ("get", "/api/surveys"),
        ("get", "/api/feedback"),
        ("get", "/api/users"),
        ("get", "/api/models/vision"),
        ("post", "/api/surveys"),
    ]:
        assert getattr(client, method)(path).status_code in (401, 422)
    assert client.get("/api/surveys").json()["detail"] == "Sign in to continue."
    assert client.get("/api/health").status_code == 200
