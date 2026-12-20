"""Moves the invented company forward one day at a time, so the dashboards never show the same day twice.

Each day brings new tickets, progress on old ones, leave requests, decisions, sick days and questions.
A day's events come from its date alone, so two computers started fresh on the same day show the same company.
Nothing here touches a record that a person created in the app."""
import random
import time
from datetime import date, timedelta

from .config import settings
from .leave import working_days

FIRST_DAY = date(2026, 12, 15)  # the day after the last ticket in data/company
HISTORY = 30  # days of questions and tickets to fill in before the first day, so the charts start full
# People used in the documented questions and tests. Their leave never changes by itself.
KEEP = ("E100", "E101", "E102", "E103", "E105")
TICKETS = {
    "Software": [("Outlook keeps asking for my password", "It accepts the password, then asks again a few minutes later."), ("Excel closes when I open a large file", "Any workbook above 40 MB closes without an error."),
                 ("Design tool will not open after the update", "The window appears for a second and disappears."), ("Need the project planning tool installed", "I have joined a project that uses it."), ("Browser shows a blank page on the HR portal", "Other sites work normally.")],
    "Network": [("VPN disconnects every few minutes", "It drops during calls, most often in the afternoon."), ("Office Wi-Fi is slow on floor 3", "Pages take a long time to load near the meeting rooms."), ("Cannot open the shared drive from home", "It works in the office but not over VPN.")],
    "Account": [("Locked out after too many attempts", "I changed my phone and the old password was saved on it."), ("New joiner needs access to the team folder", "They started today and can see email only."), ("Sign-in code never arrives", "I have waited ten minutes and tried twice.")],
    "Security": [("Suspicious email asking for a payment", "It looks like it is from a director, but the address is wrong."), ("Lost my access card", "I last had it yesterday evening at reception."), ("Unexpected sign-in alert", "It shows a city I have never visited.")],
    "Hardware": [("Laptop battery lasts under an hour", "It was fully charged this morning."), ("Monitor flickers", "It happens with two different cables."), ("Laptop fan is very loud", "It starts as soon as I join a video call."), ("Docking station does not charge my laptop", "The screens work but the battery keeps falling.")],
    "Communication": [("No sound in video calls", "Colleagues hear me, but I cannot hear them."), ("Meeting room camera not found", "The room screen says no camera is connected.")],
    "RemoteWork": [("Remote desktop shows a black screen", "It connects, then stays black."), ("Need a headset for working from home", "Mine stopped working this week.")],
}
WEIGHTS = {"Software": 34, "Network": 20, "Account": 15, "Security": 8, "Hardware": 13, "Communication": 6, "RemoteWork": 4}
TOPICS = {"policy": 30, "leave_balance": 18, "leave_check": 13, "it_issue": 21, "my_tickets": 5, "holidays": 7, "my_requests": 6}
EVERY_YEAR = {(1, 1): "New Year's Day", (1, 26): "Republic Day", (4, 14): "Tamil New Year", (5, 1): "Labour Day", (8, 15): "Independence Day", (10, 2): "Gandhi Jayanti", (12, 25): "Christmas Day"}


def leave_year(d: date) -> int:
    return d.year if d.month >= 4 else d.year - 1


def catch_up(db, today: date) -> int:
    """Add every day that has not happened yet, up to today. Safe to run as often as you like."""
    db.execute("SELECT pg_advisory_xact_lock(420)")  # one writer at a time
    last = db.execute("SELECT max(day) FROM company_days").fetchone()[0]
    if last is None:
        # The starting data has no request or resolution dates, so give it sensible ones once.
        db.execute("UPDATE leave_requests SET created_at = least(start_date - (12 + id %% 30), %s::date - (1 + id %% 25)) WHERE request_key IS NULL", [FIRST_DAY])
        db.execute("UPDATE tickets SET resolved_at = least(created_at + make_interval(days => 1 + id * 7 %% 5), greatest(created_at, %s::date)) WHERE status = 'resolved' AND resolved_at IS NULL AND request_key IS NULL", [FIRST_DAY - timedelta(1)])
        for i in range(HISTORY, 0, -1):
            day = FIRST_DAY - timedelta(i)
            rng = random.Random(day.toordinal())
            questions(db, day, rng)
            tickets(db, day, rng, day.weekday() < 5)
        last = FIRST_DAY - timedelta(1)
    added = 0
    while last < today:
        last += timedelta(1)
        one_day(db, last)
        db.execute("INSERT INTO company_days (day) VALUES (%s)", [last])
        added += 1
    return added


def one_day(db, day: date) -> None:
    rng = random.Random(day.toordinal())
    if (day.month, day.day) == (4, 1):
        new_leave_year(db, day)
    holidays = dict(db.execute("SELECT day, name FROM holidays").fetchall())
    open_day = day.weekday() < 5 and day not in holidays
    questions(db, day, rng, open_day)
    tickets(db, day, rng, open_day)
    if open_day:
        decide_leave(db, rng)
        new_leave(db, day, rng, holidays)


def questions(db, day: date, rng: random.Random, open_day: bool | None = None) -> None:
    """Totals only: how many questions of each kind the assistant was asked. No invented conversations."""
    busy = day.weekday() < 5 if open_day is None else open_day
    for topic, weight in TOPICS.items():
        asked = round(weight / 100 * rng.randint(26, 46) * (1 if busy else 0.2))
        missed = sum(rng.random() < 0.12 for _ in range(asked)) if topic == "policy" else 0
        db.execute("INSERT INTO question_counts VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING", [day, topic, asked, missed])


def tickets(db, day: date, rng: random.Random, open_day: bool) -> None:
    if open_day:  # the IT team works through the queue
        for tid, status, priority, age in db.execute("""SELECT id, status, priority, %s::date - created_at::date FROM tickets
                WHERE status <> 'resolved' AND request_key IS NULL AND created_at::date < %s ORDER BY id""", [day, day]).fetchall():
            speed = {"Urgent": 0.6, "High": 0.45}.get(priority, 0.3) + (0.35 if age > 20 else 0.1 if age > 10 else 0)
            if rng.random() < speed:
                new = "in progress" if status == "open" else "resolved"
                db.execute("UPDATE tickets SET status=%s, resolved_at=CASE WHEN %s='resolved' THEN %s::date + time '16:00' END WHERE id=%s", [new, new, day, tid])
    people = [r[0] for r in db.execute("SELECT emp_id FROM employees WHERE emp_id <> ALL(%s) ORDER BY emp_id", [list(KEEP)]).fetchall()]
    for n in range(rng.randint(3, 7) if open_day else rng.randint(0, 2)):
        kind = rng.choices(list(WEIGHTS), list(WEIGHTS.values()))[0]
        subject, text = rng.choice(TICKETS[kind])
        db.execute("INSERT INTO tickets (emp_id, subject, description, category, priority, created_at) VALUES (%s,%s,%s,%s,%s,%s::date + make_interval(hours => 9, mins => %s))",
                   [rng.choice(people), subject, text, kind, rng.choices(["Low", "Medium", "High"], [20, 58, 22] if kind != "Security" else [5, 35, 60])[0], day, n * 55 + rng.randint(0, 50)])


def decide_leave(db, rng: random.Random) -> None:
    for rid, emp, kind, start, days in db.execute("SELECT id, emp_id, leave_type, start_date, days FROM leave_requests WHERE status='pending' AND request_key IS NULL ORDER BY id").fetchall():
        if rng.random() < 0.4:
            left = db.execute("SELECT entitled - used FROM leave_balances WHERE emp_id=%s AND leave_type=%s AND leave_year=%s", [emp, kind, leave_year(start)]).fetchone()
            yes = rng.random() < 0.88 and bool(left) and left[0] >= days
            db.execute("UPDATE leave_requests SET status=%s WHERE id=%s", ["approved" if yes else "rejected", rid])
            if yes:
                db.execute("UPDATE leave_balances SET used=used+%s WHERE emp_id=%s AND leave_type=%s AND leave_year=%s", [days, emp, kind, leave_year(start)])


def new_leave(db, day: date, rng: random.Random, holidays: dict) -> None:
    people = [r[0] for r in db.execute("SELECT emp_id FROM employees WHERE emp_id <> ALL(%s) ORDER BY emp_id", [list(KEEP)]).fetchall()]
    plans = [("sick", day, rng.randint(0, 1), "approved") for _ in range(rng.choice([0, 0, 1, 1, 2]))]
    plans += [(rng.choices(["annual", "casual"], [75, 25])[0], day + timedelta(rng.randint(8, 50)), rng.randint(0, 4), "pending") for _ in range(rng.randint(1, 3))]
    for kind, start, more, status in plans:
        emp = rng.choice(people)
        while start.weekday() > 4 or start in holidays:
            start += timedelta(1)
        end = start + timedelta(min(more, 1) if kind == "casual" else more)
        while end.weekday() > 4 or end in holidays:
            end -= timedelta(1)
        days = working_days(start, end, holidays)
        left = db.execute("SELECT entitled - used FROM leave_balances WHERE emp_id=%s AND leave_type=%s AND leave_year=%s", [emp, kind, leave_year(start)]).fetchone()
        busy = db.execute("SELECT 1 FROM leave_requests WHERE emp_id=%s AND status IN ('pending','approved') AND start_date<=%s AND end_date>=%s", [emp, end, start]).fetchone()
        if days < 1 or busy or not left or left[0] < days or leave_year(start) != leave_year(end):
            continue
        db.execute("INSERT INTO leave_requests (emp_id, leave_type, start_date, end_date, days, status, created_at) VALUES (%s,%s,%s,%s,%s,%s,%s::date + time '10:00')", [emp, kind, start, end, days, status, day])
        if status == "approved":
            db.execute("UPDATE leave_balances SET used=used+%s WHERE emp_id=%s AND leave_type=%s AND leave_year=%s", [days, emp, kind, leave_year(start)])


def new_leave_year(db, day: date) -> None:
    """1 April: fresh balances, with unused annual leave carried over up to the policy limit, and the fixed-date holidays."""
    limit = db.execute("SELECT (rules->>'carry_over_limit')::int FROM clauses WHERE rules ? 'carry_over_limit' AND valid_from <= %s AND (valid_to IS NULL OR valid_to >= %s) ORDER BY valid_from DESC LIMIT 1", [day, day]).fetchone()
    db.execute("""INSERT INTO leave_balances (emp_id, leave_type, leave_year, entitled, used)
        SELECT b.emp_id, b.leave_type, %s, CASE b.leave_type WHEN 'annual' THEN 18 + least(greatest(b.entitled - b.used, 0), %s) WHEN 'sick' THEN 10 ELSE 6 END, 0
        FROM leave_balances b WHERE b.leave_year = %s ON CONFLICT DO NOTHING""", [day.year, limit[0] if limit else 0, day.year - 1])
    for (m, d), name in EVERY_YEAR.items():
        when = date(day.year + (m < 4 or (m, d) == (4, 14)), m, d)
        db.execute("INSERT INTO holidays VALUES (%s, %s) ON CONFLICT DO NOTHING", [when, name])


def main() -> None:
    from .seed import connect
    while True:
        try:
            with connect() as db:
                if n := catch_up(db, settings().today()):
                    print(f"Added {n} new day(s) of company data.", flush=True)
        except Exception as e:  # the database may be restarting; the next round tries again
            print(f"Could not add today's data yet: {type(e).__name__}", flush=True)
        time.sleep(600)


if __name__ == "__main__":
    main()
