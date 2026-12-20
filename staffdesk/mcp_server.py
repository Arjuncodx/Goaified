"""MCP server: the only door to employee records.

Tools are narrow, there is no "run SQL" tool, and none returns salaries. Identity comes from a signed
token and is handed to PostgreSQL, whose row-level security decides which rows exist for that person.
"""
import contextlib
from datetime import date, timedelta

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from starlette.responses import JSONResponse
from starlette.routing import Route

from .auth import verify
from .config import settings
from .leave import working_days

pool = AsyncConnectionPool(settings().mcp_db_url, min_size=1, max_size=6, open=False, check=AsyncConnectionPool.check_connection, kwargs={"row_factory": dict_row})


class Verifier:
    async def verify_token(self, token: str) -> AccessToken | None:
        c = verify(token, "staffdesk-mcp")
        return c and AccessToken(token=token, client_id="staffdesk-agent", scopes=c["scope"].split(), expires_at=c["exp"], subject=c["sub"])


server = MCPServer("staffdesk-records", instructions="HR and IT records for the signed-in employee.", token_verifier=Verifier(), log_level="WARNING",
                   auth=AuthSettings(issuer_url="http://staffdesk.local", resource_server_url=None, required_scopes=["read"], validate_token_resource=False))


@contextlib.asynccontextmanager
async def records(write: bool = False):
    """A transaction in which PostgreSQL knows who is asking."""
    token = get_access_token()
    if token is None or not token.subject:
        raise ToolError("Sign-in required.")
    if write and "write" not in token.scopes:
        raise ToolError("This change has not been approved by the employee.")
    async with pool.connection() as db:
        await db.execute("SELECT set_config('app.emp_id', %s, true)", [token.subject])
        yield db, token.subject


async def rows(db, query, args=()):
    return [dict(r) for r in await (await db.execute(query, args)).fetchall()]


@server.tool()
async def get_leave_balance(leave_year: int, employee_id: str | None = None) -> dict:
    """Leave entitled, used and left, per leave type, for one leave year (named by its first calendar year)."""
    async with records() as (db, me):
        return {"balances": await rows(db, """SELECT emp_id, leave_type, entitled::float, used::float,
            (entitled - used - COALESCE((SELECT sum(days) FROM leave_requests r WHERE r.emp_id=b.emp_id AND r.leave_type=b.leave_type
              AND r.request_key IS NOT NULL AND r.status='pending'),0))::float AS left
            FROM leave_balances b WHERE emp_id=%s AND leave_year=%s ORDER BY leave_type""", [employee_id or me, leave_year])}


@server.tool()
async def get_my_profile() -> dict:
    """The signed-in employee's own team, title, location, joining date and manager."""
    async with records() as (db, _):
        return {"profile": (await rows(db, "SELECT * FROM my_profile()"))[0]}


@server.tool()
async def list_holidays(start: date, end: date) -> dict:
    """Company holidays between two dates."""
    async with records() as (db, _):
        return {"holidays": await rows(db, "SELECT day, name FROM holidays WHERE day BETWEEN %s AND %s ORDER BY day", [start, end])}


@server.tool()
async def get_team_cover(start: date, end: date) -> dict:
    """How many teammates are on approved leave. Never says who or why."""
    async with records() as (db, _):
        return (await rows(db, "SELECT teammates_away(%s,%s) AS away", [start, end]))[0]


@server.tool()
async def list_leave_requests() -> dict:
    """The signed-in employee's own leave requests, newest first."""
    async with records() as (db, me):
        return {"requests": await rows(db, "SELECT id, leave_type, start_date, end_date, days::float, status FROM leave_requests WHERE emp_id=%s ORDER BY start_date DESC LIMIT 20", [me])}


@server.tool()
async def list_tickets() -> dict:
    """The signed-in employee's own tickets, newest first."""
    async with records() as (db, me):
        return {"tickets": await rows(db, "SELECT id, subject, category, priority, status, created_at::date AS created FROM tickets WHERE emp_id=%s ORDER BY created_at DESC, id DESC LIMIT 20", [me])}


@server.tool()
async def list_assets() -> dict:
    """Laptops and other equipment assigned to the signed-in employee."""
    async with records() as (db, me):
        return {"assets": await rows(db, "SELECT asset_tag, kind, model, assigned_on, warranty_until FROM assets WHERE emp_id=%s ORDER BY kind", [me])}


@server.tool()
async def get_hr_insights(today: date, carry_over_limit: int) -> dict:
    """HR only: leave and ticket patterns across the company. Tickets are totals, never their text."""
    async with records() as (db, _):
        if (await rows(db, "SELECT my_role() AS role"))[0]["role"] != "hr":
            raise ToolError("Only HR can see company insights.")
        year = today.year if today.month >= 4 else today.year - 1
        return {
            "people": await rows(db, """SELECT e.emp_id, e.name, e.team, b.entitled::float, b.used::float, (b.entitled-b.used)::float AS left
                FROM employees e JOIN leave_balances b USING (emp_id) WHERE b.leave_type='annual' AND b.leave_year=%s ORDER BY 6 DESC, name""", [year]),
            "at_risk": await rows(db, """SELECT e.name, e.team, (b.entitled-b.used-%(limit)s)::float AS lost FROM employees e JOIN leave_balances b USING (emp_id)
                WHERE b.leave_type='annual' AND b.leave_year=%(year)s AND b.entitled-b.used > %(limit)s ORDER BY 3 DESC, name""", {"limit": carry_over_limit, "year": year}),
            "upcoming": await rows(db, """SELECT e.name, e.team, r.start_date, r.end_date, r.days::float, r.status FROM leave_requests r JOIN employees e USING (emp_id)
                WHERE r.status IN ('approved','pending') AND r.end_date >= %s ORDER BY r.start_date, e.name LIMIT 200""", [today]),
            "recent": await rows(db, "SELECT created_at::date AS day, leave_type, count(*)::int AS n FROM leave_requests WHERE created_at::date BETWEEN %s AND %s GROUP BY 1, 2 ORDER BY 1", [today - timedelta(days=29), today]),
            "tickets": await rows(db, "SELECT * FROM ticket_totals(%s)", [today - timedelta(days=90)])}


@server.tool()
async def get_it_desk() -> dict:
    """IT only: the ticket queue with who raised each one, and every assigned device."""
    async with records() as (db, _):
        if (await rows(db, "SELECT my_role() AS role"))[0]["role"] != "it":
            raise ToolError("Only IT can see the ticket queue.")
        return {"tickets": await rows(db, "SELECT * FROM ticket_queue() ORDER BY status = 'resolved', created DESC, id DESC LIMIT 1000"),
                "devices": await rows(db, "SELECT * FROM device_list() ORDER BY warranty_until, asset_tag")}


@server.tool()
async def update_ticket(ticket_id: int, status: str) -> dict:
    """IT only: move a ticket to open, in progress or resolved. Needs an approved (write) token."""
    if status not in ("open", "in progress", "resolved"):
        raise ToolError("Status must be open, in progress or resolved.")
    async with records(write=True) as (db, _):
        done = await rows(db, "UPDATE tickets SET status=%s WHERE id=%s RETURNING id, status", [status, ticket_id])
        if not done:
            raise ToolError("Only IT can change a ticket.")  # row-level security matched no row
        return done[0]


@server.tool()
async def create_ticket(subject: str, description: str, category: str, priority: str, request_key: str) -> dict:
    """Create a helpdesk ticket. Needs an approved (write) token. The same request_key never creates two."""
    if priority not in ("Low", "Medium", "High"):
        raise ToolError("Priority must be Low, Medium or High.")
    async with records(write=True) as (db, me):
        await db.execute("""INSERT INTO tickets (emp_id,subject,description,category,priority,request_key) VALUES (%s,%s,%s,%s,%s,%s)
            ON CONFLICT (request_key) DO NOTHING""", [me, subject[:120], description[:2000], category[:40], priority, request_key])
        return (await rows(db, "SELECT id, status FROM tickets WHERE request_key=%s", [request_key]))[0]


@server.tool()
async def create_leave_request(leave_type: str, start: date, end: date, request_key: str) -> dict:
    """Send a leave request to the manager. Needs an approved (write) token. Days are recounted here, not trusted."""
    async with records(write=True) as (db, me):
        await db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [me])  # one request at a time per person
        if done := await rows(db, "SELECT id, days::float, status FROM leave_requests WHERE request_key=%s", [request_key]):
            return done[0]
        holidays = {r["day"]: r["name"] for r in await rows(db, "SELECT day, name FROM holidays")}
        days = working_days(start, end, holidays)
        if await rows(db, "SELECT 1 FROM leave_requests WHERE emp_id=%s AND status IN ('pending','approved') AND start_date<=%s AND end_date>=%s", [me, end, start]):
            raise ToolError("You already have leave that overlaps these dates.")
        year = start.year if start.month >= 4 else start.year - 1
        bal = await rows(db, """SELECT (entitled-used-COALESCE((SELECT sum(days) FROM leave_requests WHERE emp_id=%s AND leave_type=%s AND status='pending' AND request_key IS NOT NULL),0))::float AS left
            FROM leave_balances WHERE emp_id=%s AND leave_type=%s AND leave_year=%s""", [me, leave_type, me, leave_type, year])
        if not bal or days < 1 or days > bal[0]["left"]:
            raise ToolError("There is not enough leave left for these dates.")
        return (await rows(db, """INSERT INTO leave_requests (emp_id,leave_type,start_date,end_date,days,status,request_key)
            VALUES (%s,%s,%s,%s,%s,'pending',%s) RETURNING id, days::float, status""", [me, leave_type, start, end, days, request_key]))[0]


app = server.streamable_http_app(stateless_http=True, json_response=True, host="0.0.0.0",
                                 transport_security=TransportSecuritySettings(allowed_hosts=["mcp:8001", "localhost:8001", "127.0.0.1:8001"]))
_inner = app.router.lifespan_context


@contextlib.asynccontextmanager
async def lifespan(a):
    await pool.open(wait=True)
    async with _inner(a) as state:
        yield state
    await pool.close()


app.router.lifespan_context = lifespan


async def health(_):
    async with pool.connection() as db:
        await db.execute("SELECT 1")
    return JSONResponse({"ok": True})


app.router.routes.append(Route("/health", health))
