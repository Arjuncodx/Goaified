"""A picture for each answer, built only from the records and clauses the answer used. No model is involved."""
import re
from datetime import date, timedelta

_UNIT = r"(?:working days?|days?|weeks?|months?|years?|hours?|minutes?|seconds?|characters?|people|children|passwords?|%)"
_FIGURE = re.compile(rf"(INR [\d,]+|\d{{1,2}}:\d\d|\b\d[\d,.]*(?:\s+[a-z-]+){{0,3}}?\s+{_UNIT}\b|\b\d+%)", re.I)


def figures(body: str, limit: int = 4) -> dict | None:
    """The numbers in a clause, each with the words around it."""
    out, seen = [], set()
    for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", body):
        for m in _FIGURE.finditer(sentence):
            if m[0].lower() not in seen:
                seen.add(m[0].lower())
                out.append({"value": m[0], "label": sentence, "at": m.start()})
    return {"kind": "figures", "items": out[:limit]} if out else None


def steps(body: str) -> dict | None:
    """Turn "do this, do that, then try again" into a list to tick off."""
    out = []
    for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", body):
        text = sentence.split(": ", 1)[-1].rstrip(".")
        if ": " in sentence or sentence.startswith("If ") and not out:
            text = re.sub(r"^If [^,]+, ", "", text)
            out += [p for p in re.split(r",\s+(?:and\s+|then\s+)?|\s+and\s+(?=[a-z]+ (?:the|it|your|pending)\b)", text) if p]
        else:
            out.append(text)
    out = [p[0].upper() + p[1:] for p in out]
    return {"kind": "steps", "items": out} if len(out) > 1 else None


def balances(rows: list[dict], who: str | None) -> dict:
    return {"kind": "balances", "who": who, "items": [{k: r[k] for k in ("leave_type", "entitled", "used", "left")} for r in rows]}


def calendar(start: date, end: date, holidays: dict[date, str], days: int, balance: float, kind: str, ok: bool) -> dict:
    """Whole weeks around the dates, so the weekend and holiday effect is visible."""
    first, last = start - timedelta(start.weekday()), end + timedelta(6 - end.weekday())
    cells = []
    for i in range(min((last - first).days + 1, 42)):
        d = first + timedelta(i)
        inside = start <= d <= end
        cells.append({"date": str(d), "state": "holiday" if d in holidays else "weekend" if d.weekday() > 4 else "leave" if inside else "work", "inside": inside, "note": holidays.get(d, "")})
    return {"kind": "calendar", "cells": cells, "days": days, "left": balance - days, "balance": balance, "leave_type": kind, "ok": ok}


def progress(rows: list[dict], what: str) -> dict | None:
    if not rows:
        return None
    if what == "tickets":
        items = [{"title": r["subject"], "note": f"Ticket {r['id']}, {r['category']}", "date": r["created"], "status": r["status"]} for r in rows[:5]]
    else:
        items = [{"title": f"{r['leave_type'].title()} leave, {r['days']:g} days", "note": f"Request {r['id']}", "date": r["start_date"], "to": r["end_date"], "status": r["status"]} for r in rows[:5]]
    return {"kind": "progress", "what": what, "items": items}


def devices(rows: list[dict], today: date) -> dict | None:
    items = []
    for r in rows:
        a, b = date.fromisoformat(r["assigned_on"]), date.fromisoformat(r["warranty_until"])
        items.append({"tag": r["asset_tag"], "model": r["model"], "kind": r["kind"], "until": str(b), "expired": b < today,
                      "used": max(0, min(100, round(100 * (today - a).days / max(1, (b - a).days))))})
    return {"kind": "devices", "items": items} if items else None
