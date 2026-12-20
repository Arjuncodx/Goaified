"""New company data arrives every day. Runs in a transaction that is rolled back."""
import os
from datetime import date, timedelta

import psycopg
import pytest
from staffdesk import daily


@pytest.fixture
def db():
    with psycopg.connect(os.environ["ADMIN_DB_URL"]) as c:
        yield c
        c.rollback()


def last(db):
    return db.execute("SELECT max(day) FROM company_days").fetchone()[0]


def totals(db):
    return [db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("tickets", "leave_requests", "question_counts")]


def test_each_day_is_added_once(db):
    today, before = last(db), totals(db)
    assert daily.catch_up(db, today) == 0 and totals(db) == before
    assert daily.catch_up(db, today + timedelta(7)) == 7
    assert all(now > then for now, then in zip(totals(db), before))
    assert daily.catch_up(db, today + timedelta(7)) == 0


def test_the_same_day_is_the_same_everywhere(db):
    state = lambda: db.execute("SELECT emp_id, subject, status, created_at FROM tickets ORDER BY created_at, emp_id, subject LIMIT 500").fetchall()
    day, results = last(db) + timedelta(20), []
    for _ in range(2):
        with db.transaction(force_rollback=True):
            daily.catch_up(db, day)
            results.append(state())
    assert results[0] == results[1]


def test_people_s_own_records_are_left_alone(db):
    db.execute("INSERT INTO tickets (emp_id, subject, description, category, priority, request_key, created_at) VALUES ('E102','mine','x','Software','High','own-1', now() - interval '30 days')")
    balance = lambda: db.execute("SELECT * FROM leave_balances WHERE emp_id='E102' ORDER BY leave_type").fetchall()
    before = balance()
    daily.catch_up(db, last(db) + timedelta(40))
    assert db.execute("SELECT status FROM tickets WHERE request_key='own-1'").fetchone()[0] == "open" and balance() == before


def test_a_year_of_days_stays_believable(db):
    end = date(2027, 12, 20)
    daily.catch_up(db, end)
    live = db.execute("SELECT count(*) FROM tickets WHERE status <> 'resolved' AND request_key IS NULL").fetchone()[0]
    assert 3 <= live <= 80, live
    assert not db.execute("SELECT 1 FROM leave_balances WHERE used > entitled").fetchall()
    assert not db.execute("SELECT 1 FROM tickets WHERE request_key IS NULL AND ((status = 'resolved') <> (resolved_at IS NOT NULL) OR resolved_at::date < created_at::date)").fetchall()
    years = {r[0] for r in db.execute("SELECT DISTINCT leave_year FROM leave_balances").fetchall()}
    assert years == {2026, 2027}
    assert db.execute("SELECT count(*) FROM holidays WHERE day > %s", [end]).fetchone()[0] >= 3
    assert not db.execute("SELECT 1 FROM leave_requests a JOIN leave_requests b ON a.emp_id=b.emp_id AND a.id<b.id AND a.start_date<=b.end_date AND b.start_date<=a.end_date AND a.status IN ('pending','approved') AND b.status IN ('pending','approved')").fetchall()


def test_dashboards_show_the_daily_movement(person):
    hr = person("E101").http.get("/api/insights").json()
    assert len(hr["trend"]) == 30 and sum(d["asked"] for d in hr["trend"]) == hr["questions"] > 100
    assert len(hr["heat"]["days"]) == 10 and {r["team"] for r in hr["heat"]["rows"]} == set(hr["all_teams"])
    desk = person("E104").http.get("/api/it").json()
    assert sum(d["raised"] for d in desk["days"]) > 0 and sum(d["resolved"] for d in desk["days"]) > 0
