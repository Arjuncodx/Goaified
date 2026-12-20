"""Signed identities: a browser session, and a one-minute token for each trip to the MCP server."""
import time

import jwt

from .config import settings

# Demo sign-in has no passwords. Replace with company single sign-on before real use.
PERSONAS = [
    {"emp_id": "E102", "name": "Asha Raman", "title": "Software Engineer", "role": "employee"},
    {"emp_id": "E105", "name": "Ritu Saxena", "title": "QA Engineer, no annual leave left", "role": "employee"},
    {"emp_id": "E103", "name": "Vikram Shetty", "title": "Engineering Manager", "role": "manager"},
    {"emp_id": "E101", "name": "Meera Nair", "title": "HR Manager", "role": "hr"},
    {"emp_id": "E104", "name": "Joseph Mathew", "title": "IT Support Lead", "role": "it"},
]
BY_ID = {p["emp_id"]: p for p in PERSONAS}


def sign(emp_id: str, audience: str, seconds: int, scope: str = "read") -> str:
    return jwt.encode({"sub": emp_id, "aud": audience, "scope": scope, "exp": int(time.time()) + seconds}, settings().jwt_secret, "HS256")


def verify(token: str, audience: str) -> dict | None:
    try:
        return jwt.decode(token, settings().jwt_secret, ["HS256"], audience=audience, options={"require": ["exp", "sub", "aud"]})
    except jwt.PyJWTError:
        return None
