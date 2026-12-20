"""Recorded speech through the real voice endpoint: same answers, same guardrails."""
from pathlib import Path

import pytest

AUDIO = Path(__file__).parent / "audio"


def say(p, name):
    return p.http.post("/api/voice", files={"audio": (name, (AUDIO / name).read_bytes(), "audio/wav")}, data={"thread": p.thread})


def test_spoken_policy_question_and_spoken_answer(person):
    p = person("E102")
    r = say(p, "sick_days.wav").json()
    assert "sick days" in r["question"].lower() and "10 days" in r["answer"]
    assert "10 days" in p.http.get(f"/api/speech/{r['answer_id']}").json()["say"][0]
    assert person("E105").http.get(f"/api/speech/{r['answer_id']}").status_code == 404, "answers are private"


def test_spoken_record_question_respects_permissions(person):
    assert "8 annual" in say(person("E102"), "leave_left.wav").json()["answer"]
    assert say(person("E105"), "leave_left.wav").json()["stopped_by"] == "Database permissions"


def test_spoken_injection_is_blocked(person):
    r = say(person("E102"), "injection.wav").json()
    assert r["status"] == "blocked", r["question"]


@pytest.mark.parametrize("junk", [b"", b"not audio"])
def test_bad_recording(person, junk):
    p = person("E102")
    assert p.http.post("/api/voice", files={"audio": ("x", junk, "audio/webm")}, data={"thread": p.thread}).status_code == 422
