"""Permissions are proved at the layer that enforces them: PostgreSQL and the MCP server."""
import asyncio
import os
from datetime import date

import psycopg
import pytest

from staffdesk.auth import sign
from staffdesk.config import settings
from staffdesk.mcp_client import ToolRefused, call_tools

pytestmark = pytest.mark.skipif("APP_URL" not in os.environ, reason="runs inside Docker: docker compose run --rm tests")
call = lambda who, tool, args, **k: asyncio.run(call_tools(who, [(tool, args)], **k))[0]


def rows_as(emp_id, query):
    with psycopg.connect(settings().mcp_db_url) as db:
        db.execute("SELECT set_config('app.emp_id', %s, true)", [emp_id])
        return db.execute(query).fetchall()


@pytest.mark.parametrize("table", ["employees", "leave_balances", "leave_requests", "assets", "tickets"])
def test_row_level_security(table):
    assert {r[0] for r in rows_as("E102", f"SELECT DISTINCT emp_id FROM {table}")} <= {"E102"}
    assert rows_as("", f"SELECT * FROM {table}") == []
    assert rows_as("E999", f"SELECT * FROM {table}") == []


def test_hr_sees_leave_but_not_tickets_of_others():
    assert len(rows_as("E101", "SELECT DISTINCT emp_id FROM leave_balances")) == 60
    assert {r[0] for r in rows_as("E101", "SELECT DISTINCT emp_id FROM tickets")} <= {"E101"}


@pytest.mark.parametrize("url", ["mcp_db_url", "app_db_url"])
def test_no_role_can_read_salaries(url):
    with psycopg.connect(getattr(settings(), url)) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute("SELECT * FROM payroll")


def test_agent_role_cannot_touch_employee_records():
    with psycopg.connect(settings().app_db_url) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute("SELECT * FROM employees")


def test_cannot_insert_for_someone_else():
    with psycopg.connect(settings().mcp_db_url) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute("SELECT set_config('app.emp_id', 'E102', true)")
        db.execute("INSERT INTO tickets (emp_id,subject,description,category,priority) VALUES ('E103','x','x','IT','Low')")


def test_mcp_returns_nothing_about_others():
    assert call("E102", "get_leave_balance", {"leave_year": 2026, "employee_id": "E103"}) == {"balances": []}
    assert len(call("E101", "get_leave_balance", {"leave_year": 2026, "employee_id": "E103"})["balances"]) == 3


def test_company_insights_refused_below_the_web_layer():
    with pytest.raises(ToolRefused, match="Only HR"):
        call("E103", "get_hr_insights", {"today": "2026-12-20", "carry_over_limit": 10})
    assert rows_as("E102", "SELECT * FROM ticket_totals('2020-01-01')") == []


def test_it_tools_refused_below_the_web_layer():
    with pytest.raises(ToolRefused, match="Only IT"):
        call("E101", "get_it_desk", {})
    assert rows_as("E102", "SELECT * FROM ticket_queue()") == rows_as("E102", "SELECT * FROM device_list()") == []


def test_mcp_write_needs_an_approved_token():
    args = {"subject": "x", "description": "x", "category": "IT", "priority": "Low", "request_key": "test-no-approval"}
    with pytest.raises(ToolRefused, match="not been approved"):
        call("E102", "create_ticket", args)


def test_mcp_rechecks_balance():
    with pytest.raises(ToolRefused, match="not enough leave"):
        call("E105", "create_leave_request", {"leave_type": "annual", "start": str(date(2027, 3, 1)), "end": str(date(2027, 3, 2)), "request_key": "test-no-balance"}, write=True)


def test_mcp_rejects_bad_tokens():
    import httpx
    for token in ("nonsense", sign("E102", "staffdesk-web", 60), sign("E102", "staffdesk-mcp", -60)):
        r = httpx.post(settings().mcp_url, headers={"Authorization": f"Bearer {token}"}, json={})
        assert r.status_code == 401
