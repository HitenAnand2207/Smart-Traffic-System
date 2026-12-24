import os
import sys
import tempfile
from pathlib import Path

# TEST_DATABASE_URL runs the same tests on Postgres. Its tables are dropped, so never point it at real data.
os.environ["DATABASE_URL"] = os.getenv("TEST_DATABASE_URL") or f"sqlite:///{Path(tempfile.mkdtemp()).as_posix()}/test.db"
sys.path.insert(0, str(Path(__file__).parent.parent))

import pytest
from fastapi.testclient import TestClient
from api import index

ANA = {"name": "Ana", "email": "Ana@Example.com", "password": "correct horse"}


@pytest.fixture
def client():
    index.meta.drop_all(index.engine())
    index.meta.create_all(index.engine())
    return TestClient(index.app)


def other():
    return TestClient(index.app)


def test_signup_login_logout(client):
    assert client.get("/api/auth/me").json() is None
    made = client.post("/api/auth/signup", json=ANA)
    assert made.status_code == 201 and "httponly" in made.headers["set-cookie"].lower()
    assert client.get("/api/auth/me").json() == {"email": "ana@example.com", "name": "Ana"}
    old = client.cookies["session"]
    client.post("/api/auth/logout")
    client.cookies.set("session", old)
    assert client.get("/api/auth/me").json() is None  # revoked on the server, not just in the browser
    assert other().post("/api/auth/login", json={"email": "ana@example.com", "password": "correct horse"}).status_code == 200


def test_secrets_are_not_stored_in_clear(client):
    client.post("/api/auth/signup", json=ANA)
    with index.engine().connect() as db:
        assert ANA["password"] not in db.execute(index.select(index.users.c.password)).scalar()
        assert db.execute(index.select(index.sessions.c.token)).scalar() != client.cookies["session"]


def test_bad_input_and_duplicates(client):
    assert client.post("/api/auth/signup", json={**ANA, "password": "short"}).status_code == 422
    assert client.post("/api/auth/signup", json={**ANA, "email": "nope"}).status_code == 422
    client.post("/api/auth/signup", json=ANA)
    assert other().post("/api/auth/signup", json=ANA).status_code == 409


def test_same_error_for_unknown_email_and_wrong_password(client):
    client.post("/api/auth/signup", json=ANA)
    a = other().post("/api/auth/login", json={"email": "ana@example.com", "password": "wrong"})
    b = other().post("/api/auth/login", json={"email": "who@example.com", "password": "wrong"})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


def test_login_is_rate_limited(client):
    codes = [client.post("/api/auth/login", json={"email": "x@example.com", "password": "no"}).status_code for _ in range(9)]
    assert codes == [401] * 8 + [429]


def test_reports_are_private(client):
    assert client.get("/api/reports").status_code == 401
    client.post("/api/auth/signup", json=ANA)
    rid = client.post("/api/reports", json={"camera": "Hanger Lane", "data": {"count": 3}}).json()["id"]
    assert client.get("/api/reports").json()[0]["data"] == {"count": 3}
    bob = other()
    bob.post("/api/auth/signup", json={**ANA, "email": "bob@example.com"})
    assert bob.get("/api/reports").json() == []
    assert bob.delete(f"/api/reports/{rid}").status_code == 404
    assert client.delete(f"/api/reports/{rid}").status_code == 204


def test_deleting_account_removes_everything(client):
    client.post("/api/auth/signup", json=ANA)
    client.post("/api/reports", json={"camera": "c", "data": {}})
    assert client.delete("/api/auth/me").status_code == 204
    with index.engine().connect() as db:
        for table in (index.users, index.sessions, index.reports):
            assert db.scalar(index.select(index.func.count()).select_from(table)) == 0


def test_cross_site_writes_blocked(client):
    assert client.post("/api/auth/logout", headers={"sec-fetch-site": "cross-site"}).status_code == 403


def test_relay_only_serves_known_cameras(client):
    assert client.get("/api/still/9999").status_code == 404
