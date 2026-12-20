"""What HR should look at first. Every figure is counted in code from records, not written by a model."""
from datetime import date, timedelta

from .mcp_client import call_tools
from .search import rule_clauses

TOPICS = {"policy": "Policies", "leave_balance": "Leave", "leave_check": "Leave", "leave_book": "Leave", "my_requests": "Leave", "holidays": "Leave", "my_profile": "My details", "unclear": "Needed more detail", "it_issue": "IT problems",
          "ticket_create": "IT problems", "my_tickets": "IT problems", "my_assets": "IT problems", "blocked": "Blocked for safety", "approval": "Approvals"}


def name(topic: str) -> str:
    return TOPICS.get(topic, "Outside HR and IT")


def people(n: int) -> str:
    return "1 person" if n == 1 else f"{n} people"


def weeks(upcoming: list[dict], today: date, count: int = 8) -> list[dict]:
    """How many different people are away in each of the next weeks."""
    first = today + timedelta(days=(7 - today.weekday()) % 7)  # this week's Monday, or the next one at a weekend
    if today.weekday() < 5:
        first = today - timedelta(days=today.weekday())
    out = []
    for i in range(count):
        a, b = first + timedelta(7 * i), first + timedelta(7 * i + 4)
        away = [r for r in upcoming if r["start_date"] <= str(b) and r["end_date"] >= str(a)]
        out.append({"start": str(a), "away": len({r["name"] for r in away}), "names": sorted({f"{r['name']} ({r['team']})" for r in away})})
    return out


def clashes(upcoming: list[dict], limit: int) -> list[dict]:
    """Days on which more people from one team are away than the policy allows. One entry per team, its worst day."""
    worst: dict[str, dict] = {}
    for r in upcoming:
        d = date.fromisoformat(r["start_date"])  # the count can only rise on a day somebody's leave starts
        away = {x["name"] for x in upcoming if x["team"] == r["team"] and x["start_date"] <= str(d) <= x["end_date"]}
        if len(away) > limit and len(away) > worst.get(r["team"], {}).get("away", 0):
            worst[r["team"]] = {"team": r["team"], "day": str(d), "away": len(away), "names": sorted(away)}
    return sorted(worst.values(), key=lambda c: -c["away"])


def heat(upcoming: list[dict], teams: list[str], today: date, count: int = 10) -> dict:
    """Who is away from each team on each of the next working days."""
    days = [d for i in range(count * 2) if (d := today + timedelta(i)).weekday() < 5][:count]
    away = lambda t, d: sorted({r["name"] for r in upcoming if r["team"] == t and r["start_date"] <= str(d) <= r["end_date"]})
    return {"days": [str(d) for d in days], "rows": [{"team": t, "names": [away(t, d) for d in days]} for t in teams]}


def week_change(by_day: dict[str, int], today: date) -> dict:
    """The last 7 days against the 7 before."""
    count = lambda a, b: sum(by_day.get(str(today - timedelta(i)), 0) for i in range(a, b))
    return {"now": count(0, 7), "before": count(7, 14)}


async def build(pool, emp_id: str, today: date, team: str | None = None) -> dict:
    rules = {k: v for c in await rule_clauses(pool, today, ["carry_over_limit", "team_limit"]) for k, v in c["rules"].items()}
    data = (await call_tools(emp_id, [("get_hr_insights", {"today": str(today), "carry_over_limit": rules["carry_over_limit"]})]))[0]
    all_teams = sorted({p["team"] for p in data["people"]})
    if team:
        data = {k: [r for r in v if r["team"] == team] if k not in ("tickets", "recent") else v for k, v in data.items()}
    async with pool.connection() as db:
        asked = await (await db.execute("""SELECT topic, status, least(created_at::date, %(t)s) AS day, count(*)::int AS n FROM answers WHERE topic <> '' AND created_at::date > %(t)s::date - 30 GROUP BY 1, 2, 3
            UNION ALL SELECT topic, 'answered', day, asked - missed FROM question_counts WHERE day > %(t)s::date - 30 AND day <= %(t)s
            UNION ALL SELECT topic, 'unknown', day, missed FROM question_counts WHERE day > %(t)s::date - 30 AND day <= %(t)s""", {"t": today})).fetchall()
        gaps = await (await db.execute("SELECT count(*)::int AS n FROM gaps WHERE status='open'")).fetchone()
    ends = date(today.year + (today.month >= 4), 3, 31)
    risk, waiting = data["at_risk"], [r for r in data["upcoming"] if r["status"] == "pending"]
    empty = [p for p in data["people"] if p["left"] <= 0]
    attention = []
    if risk:
        attention.append({"title": f"{people(len(risk))} could lose annual leave on {ends.day} {ends:%B}", "view": "risk",
                          "detail": f"They hold {sum(r['lost'] for r in risk):g} days above the carry-over limit of {rules['carry_over_limit']}. Ask them to plan time off now."})
    for c in clashes(data["upcoming"], rules["team_limit"]):
        attention.append({"title": f"{c['team']} has {c['away']} people away on {date.fromisoformat(c['day']).day} {date.fromisoformat(c['day']):%B}", "view": None,
                          "detail": f"The team limit is {rules['team_limit']}. Away: {', '.join(c['names'])}."})
    if waiting:
        attention.append({"title": f"{len(waiting)} leave request{'s are' if len(waiting) != 1 else ' is'} waiting for a manager", "view": "waiting",
                          "detail": f"The earliest starts on {date.fromisoformat(waiting[0]['start_date']).day} {date.fromisoformat(waiting[0]['start_date']):%B}."})
    if gaps["n"]:
        attention.append({"title": f"{gaps['n']} question{'s have' if gaps['n'] != 1 else ' has'} no policy", "view": "gaps", "detail": "Publish a clause and the next person gets an answer."})
    if empty:
        attention.append({"title": f"{people(len(empty))} {'has' if len(empty) == 1 else 'have'} no annual leave left", "view": None, "detail": ", ".join(p["name"] for p in empty[:6]) + "."})
    teams = {}
    for p in data["people"]:
        t = teams.setdefault(p["team"], {"team": p["team"], "entitled": 0, "used": 0, "people": 0})
        t["entitled"] += p["entitled"]; t["used"] += p["used"]; t["people"] += 1
    topics: dict[str, int] = {}
    for a in asked:
        topics[name(a["topic"])] = topics.get(name(a["topic"]), 0) + a["n"]
    in_scope = [a for a in asked if a["status"] not in ("blocked", "refused")]
    total = sum(a["n"] for a in in_scope)
    trend = {str(today - timedelta(i)): {"day": str(today - timedelta(i)), "asked": 0, "answered": 0} for i in range(29, -1, -1)}
    for a in in_scope:
        trend[str(a["day"])]["asked"] += a["n"]; trend[str(a["day"])]["answered"] += a["n"] if a["status"] != "unknown" else 0
    kinds, requested = {}, {}
    for r in data["recent"]:
        kinds[r["leave_type"]] = kinds.get(r["leave_type"], 0) + r["n"]; requested[r["day"]] = requested.get(r["day"], 0) + r["n"]
    entitled, used = sum(p["entitled"] for p in data["people"]), sum(p["used"] for p in data["people"])
    ahead = weeks(data["upcoming"], today)
    return {"trend": list(trend.values()), "questions_week": week_change({d: v["asked"] for d, v in trend.items()}, today), "requests_week": week_change(requested, today),
            "leave_kinds": [{"kind": k, "n": n} for k, n in sorted(kinds.items(), key=lambda x: -x[1])], "heat": heat(data["upcoming"], [team] if team else all_teams, today), "team_limit": rules["team_limit"],
            "team": team, "all_teams": all_teams, "people": len(data["people"]), "used_share": round(100 * used / entitled) if entitled else 0, "away_next_week": ahead[0]["away"], "no_leave_left": len(empty), "attention": attention, "risk": risk, "waiting": waiting, "weeks": ahead, "tickets": data["tickets"],
            "teams": sorted(({**t, "share": round(100 * t["used"] / t["entitled"])} for t in teams.values() if t["entitled"]), key=lambda t: -t["share"]),
            "topics": sorted(({"topic": k, "n": n} for k, n in topics.items()), key=lambda x: -x["n"]),
            "questions": total, "unanswered": sum(a["n"] for a in in_scope if a["status"] == "unknown"), "gaps": gaps["n"]}


async def it_desk(emp_id: str, today: date) -> dict:
    """The IT team's queue, and what to deal with first."""
    data = (await call_tools(emp_id, [("get_it_desk", {})]))[0]
    tickets = data["tickets"]
    for t in tickets:
        t["age"] = max(0, (today - date.fromisoformat(t["created"])).days)
    live = sorted((t for t in tickets if t["status"] != "resolved"), key=lambda t: (t["priority"] not in ("High", "Urgent"), -t["age"]))
    urgent = [t for t in live if t["priority"] in ("High", "Urgent")]
    expired = [d for d in data["devices"] if d["warranty_until"] < str(today)]
    soon = [d for d in data["devices"] if str(today) <= d["warranty_until"] <= str(today + timedelta(days=90))]
    months, (y, m) = [], (today.year, today.month)
    for _ in range(6):
        months.insert(0, {"month": f"{y}-{m:02d}", "raised": sum(t["created"][:7] == f"{y}-{m:02d}" for t in tickets)})
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    kinds: dict[str, dict] = {}
    for t in tickets:
        k = kinds.setdefault(t["category"], {"category": t["category"], "raised": 0, "live": 0})
        k["raised"] += 1; k["live"] += t["status"] != "resolved"
    kinds_sorted = sorted(kinds.values(), key=lambda k: (-k["live"], -k["raised"]))
    on = lambda key, d: sum(t[key] == str(d) for t in tickets)
    days = [{"day": str(d), "raised": on("created", d), "resolved": on("resolved", d)} for i in range(29, -1, -1) if (d := today - timedelta(i))]
    fixed = sorted((date.fromisoformat(t["resolved"]) - date.fromisoformat(t["created"])).days for t in tickets if t["resolved"] and t["resolved"] > str(today - timedelta(30)))
    levels = [{"priority": p, "n": sum(t["priority"] == p for t in live)} for p in ("Urgent", "High", "Medium", "Low")]
    attention = []
    if urgent:
        attention.append({"title": f"{len(urgent)} high priority ticket{'s are' if len(urgent) != 1 else ' is'} not resolved", "detail": f"The oldest has waited {urgent[0]['age']} days: {urgent[0]['subject'][:80]}", "view": "high"})
    if live and kinds_sorted[0]["live"] > 1:
        attention.append({"title": f"{kinds_sorted[0]['category']} has the most unresolved tickets", "detail": f"{kinds_sorted[0]['live']} of {len(live)}. Look for one cause behind several.", "view": kinds_sorted[0]["category"]})
    if expired:
        attention.append({"title": f"{len(expired)} device{'s are' if len(expired) != 1 else ' is'} out of warranty", "detail": f"{len(soon)} more will follow within 90 days.", "view": "devices"})
    return {"days": days, "priorities": [x for x in levels if x["n"]], "resolve_days": fixed[len(fixed) // 2] if fixed else None,
            "raised_week": week_change({x["day"]: x["raised"] for x in days}, today), "resolved_week": week_change({x["day"]: x["resolved"] for x in days}, today),
            "tickets": tickets, "live": len(live), "high": len(urgent), "resolved_share": round(100 * (len(tickets) - len(live)) / len(tickets)) if tickets else 0,
            "average_age": round(sum(t["age"] for t in live) / len(live)) if live else 0, "expired": len(expired), "soon": len(soon),
            "devices": [{**d, "expired": d["warranty_until"] < str(today)} for d in expired + soon], "months": months, "categories": kinds_sorted, "attention": attention}
