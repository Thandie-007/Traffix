import pytest

from backend.app import accounts


@pytest.fixture(autouse=True)
def fast_passwords(monkeypatch):
    """Full-strength hashing makes every sign-in slow; tests only need it to work."""
    monkeypatch.setenv("TRAFFIX_PASSWORD_ITERATIONS", "1000")
    accounts._failures.clear()


def register(client, **overrides):
    payload = {
        "first_names": "Tendai",
        "surname": "Moyo",
        "email": "tendai@example.com",
        "phone": "+263 77 123 4567",
        "role": "field_monitor",
        "password": "traffic123",
        **overrides,
    }
    response = client.post("/api/auth/register", json=payload)
    if response.status_code == 409:  # same database, new client: sign in instead
        response = client.post(
            "/api/auth/login", json={"email": payload["email"], "password": payload["password"]}
        )
        assert response.status_code == 200, response.text
        return response.json()["user"]
    assert response.status_code == 201, response.text
    return response.json()["user"]


@pytest.fixture
def sign_in():
    """Register (and so sign in) a profile on a TestClient."""
    return register
