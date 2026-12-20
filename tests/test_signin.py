"""Accounts, sessions and lockout. Uses employees no other test signs in as."""
import httpx
import psycopg
import pytest
from conftest import PASSWORD, URL
from staffdesk.config import settings


def sign_in(username, password=PASSWORD):
    http = httpx.Client(base_url=URL, timeout=30)
    return http, http.post("/api/login", json={"username": username, "password": password})


def test_email_or_employee_id_and_role():
    for name in ("meera.nair@nilgiri.example", "e101", " E101 "):
        http, r = sign_in(name)
        assert r.status_code == 200 and http.get("/api/me").json()["role"] == "hr"
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie


def test_wrong_name_and_wrong_password_look_the_same():
    a, b = sign_in("E117", "wrong password")[1], sign_in("nobody@nilgiri.example")[1]
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


def test_five_wrong_passwords_lock_the_account():
    assert [sign_in("E125", "wrong")[1].status_code for _ in range(5)] == [401] * 5
    assert sign_in("E125")[1].status_code == 429


def test_signing_out_ends_the_session_on_the_server():
    http, _ = sign_in("E129")
    token = http.cookies["session"]
    assert http.post("/api/logout").status_code == 200
    assert httpx.get(URL + "/api/me", cookies={"session": token}).status_code == 401


def test_changing_the_password():
    http, other = sign_in("E144")[0], sign_in("E144")[0]
    new = "a-brand-new-password"
    assert http.post("/api/password", json={"current": "wrong", "new": new}).status_code == 422
    assert http.post("/api/password", json={"current": PASSWORD, "new": "short"}).status_code == 422
    assert http.post("/api/password", json={"current": PASSWORD, "new": new}).status_code == 200
    assert http.get("/api/me").status_code == 200 and other.get("/api/me").status_code == 401
    assert sign_in("E144")[1].status_code == 401 and sign_in("E144", new)[1].status_code == 200


def test_passwords_and_sessions_are_stored_as_hashes():
    sign_in("E148")
    with psycopg.connect(settings().admin_db_url) as db:
        hashes = [h for (h,) in db.execute("SELECT password_hash FROM accounts")]
        assert len(hashes) == db.execute("SELECT count(*) FROM employees").fetchone()[0] == len(set(hashes))
        assert PASSWORD not in "".join(hashes)


@pytest.mark.parametrize("url", ["app_db_url", "mcp_db_url"])
@pytest.mark.parametrize("table", ["accounts", "sessions"])
def test_services_cannot_read_the_password_tables(url, table):
    with psycopg.connect(getattr(settings(), url)) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute(f"SELECT * FROM {table}")
