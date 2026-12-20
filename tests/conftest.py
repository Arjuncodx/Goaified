import os
import uuid

import httpx
import pytest

URL = os.environ.get("APP_URL", "http://127.0.0.1:8080")
PASSWORD = os.environ.get("DEMO_PASSWORD", "Nilgiri-demo-2026")


class Person:
    def __init__(self, emp_id):
        self.http = httpx.Client(base_url=URL, timeout=90)
        self.http.post("/api/login", json={"username": emp_id, "password": PASSWORD}).raise_for_status()
        self.thread = str(uuid.uuid4())

    def ask(self, text):
        r = self.http.post("/api/chat", json={"text": text, "thread": self.thread})
        r.raise_for_status()
        return r.json()

    def decide(self, answer, approve, thread=None):
        return self.http.post("/api/approve", json={"thread": thread or self.thread, "answer_id": answer["answer_id"], "approve": approve})

    def records(self):
        return self.http.get("/api/requests").json()


@pytest.fixture
def person():
    return Person
