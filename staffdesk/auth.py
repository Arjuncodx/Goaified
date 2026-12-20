"""Passwords, browser sessions, and a one-minute token for each trip to the MCP server."""
import base64
import hashlib
import hmac
import secrets
import time

import jwt

from .config import settings

HOURS = 8
# Name and role of people who are signed in, refreshed from the database on every request.
PEOPLE: dict[str, dict] = {}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return base64.b64encode(salt + _scrypt(password, salt)).decode()


def check_password(password: str, stored: str) -> bool:
    raw = base64.b64decode(stored)
    return hmac.compare_digest(_scrypt(password, raw[:16]), raw[16:])


def _scrypt(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


# Checked when the username is unknown, so a wrong name takes as long as a wrong password.
NOBODY = hash_password(secrets.token_hex())


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def sign(emp_id: str, audience: str, seconds: int, scope: str = "read") -> str:
    return jwt.encode({"sub": emp_id, "aud": audience, "scope": scope, "exp": int(time.time()) + seconds}, settings().jwt_secret, "HS256")


def verify(token: str, audience: str) -> dict | None:
    try:
        return jwt.decode(token, settings().jwt_secret, ["HS256"], audience=audience, options={"require": ["exp", "sub", "aud"]})
    except jwt.PyJWTError:
        return None
