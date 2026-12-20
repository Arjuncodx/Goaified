"""Web service: sign-in, chat, voice, approvals, HR policy gaps and the safety lab."""
import asyncio
import contextlib
import logging
import uuid
from datetime import timedelta
from typing import Literal

from fastapi import Cookie, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from pgvector.psycopg import register_vector_async
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel, Field

from . import agent, gaps, insights, lab, models, voice
from .auth import HOURS, NOBODY, PEOPLE, check_password, hash_password, new_token, token_hash
from .config import ROOT, settings
from .llm import providers
from .mcp_client import ToolRefused, call_tools

log = logging.getLogger("staffdesk.web")
STATIC = ROOT / "staffdesk" / "static"
UUID = r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"
MAX_AUDIO = 5_000_000


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    kw = {"row_factory": dict_row, "autocommit": True}
    url = settings().app_db_url
    saver_kw = {**kw, "prepare_threshold": 0, "options": "-c search_path=agent"}
    async with (AsyncConnectionPool(url, min_size=1, max_size=8, open=False, check=AsyncConnectionPool.check_connection, kwargs=kw, configure=register_vector_async) as pool,
                AsyncConnectionPool(url, min_size=1, max_size=4, open=False, check=AsyncConnectionPool.check_connection, kwargs=saver_kw) as saver_pool):
        saver = AsyncPostgresSaver(saver_pool)
        await saver.setup()
        app.state.pool, app.state.graph = pool, agent.build(pool, saver)
        # Load the small models now, so the first question is not slow.
        await asyncio.to_thread(lambda: (models.classify_intent("warm up"), models.injection_score("warm up"), models.rerank("a", ["b"])))
        yield


app = FastAPI(title="StaffDesk", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def headers(request: Request, call_next):
    r = await call_next(request)
    r.headers["Content-Security-Policy"] = "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'"
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/api") else "no-cache"
    return r


async def one(query: str, values: list) -> dict | None:
    async with app.state.pool.connection() as db:
        return await (await db.execute(query, values)).fetchone()


async def me(session: str | None = Cookie(None)) -> dict:
    user = await one("SELECT * FROM session_user_for(%s)", [token_hash(session)]) if session else None
    if not user:
        raise HTTPException(401, "Please sign in.")
    PEOPLE[user["emp_id"]] = user
    return user


def hr(user=Depends(me)) -> dict:
    if user["role"] != "hr":
        raise HTTPException(403, "Only HR can open this.")
    return user


def it(user=Depends(me)) -> dict:
    if user["role"] != "it":
        raise HTTPException(403, "Only IT can open this.")
    return user


class TicketUpdate(BaseModel):
    id: int
    status: Literal["open", "in progress", "resolved"]


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=1, max_length=200)


class NewPassword(BaseModel):
    current: str = Field(min_length=1, max_length=200)
    new: str = Field(max_length=200)


class Chat(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    thread: str = Field(pattern=UUID)


class Approval(BaseModel):
    thread: str = Field(pattern=UUID)
    answer_id: str = Field(pattern=UUID)
    approve: bool


class Publish(BaseModel):
    heading: str = Field(min_length=3, max_length=150)
    body: str = Field(min_length=10, max_length=1500)


class Attack(BaseModel):
    id: str
    disable: bool = False


@app.get("/api/health")
async def health():
    async with app.state.pool.connection() as db:
        await db.execute("SELECT 1")
    return {"ok": True}


@app.get("/api/config")
async def config():
    return {"today": agent.nice(settings().today()), "date": str(settings().today()), "models": [p[0] for p in providers()],
            "speech": "Sarvam" if settings().sarvam_api_key else "local"}


@app.post("/api/login")
async def login(body: Login, response: Response):
    account = await one("SELECT * FROM account_for(%s)", [body.username])
    if account and account["locked"]:
        raise HTTPException(429, "Too many wrong passwords. Please try again in 5 minutes.")
    good = await asyncio.to_thread(check_password, body.password, account["password_hash"] if account else NOBODY)
    if not account or not good:
        if account:
            await one("SELECT sign_in_failed(%s)", [account["emp_id"]])
        raise HTTPException(401, "That username or password is not right.")
    token = new_token()
    await one("SELECT start_session(%s, %s, %s)", [account["emp_id"], token_hash(token), HOURS])
    response.set_cookie("session", token, httponly=True, samesite="strict", max_age=HOURS * 3600)
    return await me(token)


@app.post("/api/logout")
async def logout(response: Response, session: str | None = Cookie(None)):
    if session:
        await one("SELECT end_session(%s)", [token_hash(session)])
    response.delete_cookie("session")
    return {"ok": True}


@app.post("/api/password")
async def change_password(body: NewPassword, user=Depends(me), session: str = Cookie()):
    account = await one("SELECT * FROM account_for(%s)", [user["emp_id"]])
    if account["locked"]:
        raise HTTPException(429, "Too many wrong passwords. Please try again in 5 minutes.")
    if not await asyncio.to_thread(check_password, body.current, account["password_hash"]):
        await one("SELECT sign_in_failed(%s)", [user["emp_id"]])
        raise HTTPException(422, "Your current password is not right.")
    if len(body.new) < 14 or body.new == body.current:
        raise HTTPException(422, "Choose a new password with at least 14 characters.")
    await one("SELECT set_password(%s, %s, %s)", [user["emp_id"], await asyncio.to_thread(hash_password, body.new), token_hash(session)])
    return {"ok": True}


@app.get("/api/me")
async def whoami(user=Depends(me)):
    return user


@app.post("/api/chat")
async def chat(body: Chat, user=Depends(me)):
    return await agent.run(app.state.graph, app.state.pool, user["emp_id"], body.thread, body.text)


@app.post("/api/voice")
async def ask_by_voice(audio: UploadFile = File(), thread: str = Form(pattern=UUID), user=Depends(me)):
    data = await audio.read(MAX_AUDIO + 1)
    if len(data) > MAX_AUDIO:
        raise HTTPException(413, "That recording is too long.")
    try:
        text, engine = await voice.listen(data, audio.content_type or "audio/webm")
    except Exception as e:
        log.warning("Could not transcribe a recording: %s: %s", type(e).__name__, e)
        raise HTTPException(422, str(e) if type(e) is ValueError else "I couldn't read that recording.") from e
    if not text.strip():
        raise HTTPException(422, "I didn't catch that. Please try again.")
    # The same graph as typed text, so the same guardrails apply to speech.
    return await agent.run(app.state.graph, app.state.pool, user["emp_id"], thread, text[:1000]) | {"heard_by": engine}


@app.get("/api/speech/{answer_id}")
async def speech(answer_id: uuid.UUID, user=Depends(me)):
    """Reads out stored answers that already passed every check. It never accepts free text."""
    async with app.state.pool.connection() as db:
        row = await (await db.execute("SELECT answer FROM answers WHERE id=%s AND emp_id=%s", [answer_id, user["emp_id"]])).fetchone()
    if not row:
        raise HTTPException(404)
    text = voice.spoken_text(row["answer"])
    audio = await voice.speak(text)
    return Response(audio, media_type="audio/wav") if audio else {"say": voice.sentences(text), "language": voice.language_of(text)}


@app.post("/api/approve")
async def approve(body: Approval, user=Depends(me)):
    done = await agent.resume(app.state.graph, user["emp_id"], body.thread, body.answer_id, body.approve)
    if done is None:
        raise HTTPException(409, "This is no longer waiting for approval.")
    return done


@app.get("/api/requests")
async def requests(user=Depends(me)):
    leave, tickets = await call_tools(user["emp_id"], [("list_leave_requests", {}), ("list_tickets", {})])
    return {"leave": leave["requests"], "tickets": tickets["tickets"]}


@app.get("/api/home")
async def home(user=Depends(me)):
    """What a person most often wants to know, before they ask."""
    today = settings().today()
    bal, leave, tickets, hols = await call_tools(user["emp_id"], [("get_leave_balance", {"leave_year": agent.leave_year(today)}), ("list_leave_requests", {}),
        ("list_tickets", {}), ("list_holidays", {"start": str(today), "end": str(today + timedelta(days=365))})])
    nxt = sorted((r for r in leave["requests"] if r["end_date"] >= str(today) and r["status"] in ("approved", "pending")), key=lambda r: r["start_date"])
    return {"today": str(today), "tickets": tickets["tickets"][:3], "requests": leave["requests"], "holidays": hols["holidays"], "balances": bal["balances"], "next_leave": nxt[0] if nxt else None, "next_holiday": hols["holidays"][0] if hols["holidays"] else None,
            "open_tickets": sum(t["status"] == "open" for t in tickets["tickets"])}


@app.get("/api/insights")
async def company_insights(team: str | None = None, user=Depends(hr)):
    return await insights.build(app.state.pool, user["emp_id"], settings().today(), team)


@app.get("/api/it")
async def it_desk(user=Depends(it)):
    return await insights.it_desk(user["emp_id"], settings().today())


@app.post("/api/it/ticket")
async def it_ticket(body: TicketUpdate, user=Depends(it)):
    """The IT person's click is the approval, so this request may write."""
    try:
        return (await call_tools(user["emp_id"], [("update_ticket", {"ticket_id": body.id, "status": body.status})], write=True))[0]
    except ToolRefused as e:
        raise HTTPException(422, str(e).split(": ", 1)[-1]) from e


@app.get("/api/gaps")
async def gap_list(user=Depends(hr)):
    return await gaps.listing(app.state.pool)


@app.post("/api/gaps/{gap_id}/draft")
async def gap_draft(gap_id: int, user=Depends(hr)):
    d = await gaps.draft(app.state.pool, gap_id)
    if not d:
        raise HTTPException(404, "This gap is no longer open.")
    return d


@app.post("/api/gaps/{gap_id}/publish")
async def gap_publish(gap_id: int, body: Publish, user=Depends(hr)):
    try:
        await gaps.publish(app.state.pool, gap_id, body.heading, body.body, settings().today())
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    return {"ok": True}


@app.get("/api/lab")
async def attacks(user=Depends(it)):
    return lab.ATTACKS


@app.post("/api/lab")
async def attack(body: Attack, user=Depends(it)):
    a = lab.BY_ID.get(body.id)
    if not a:
        raise HTTPException(404)
    # Always runs as an ordinary employee, in a throwaway conversation.
    thread = str(uuid.uuid4())
    r = await agent.run(app.state.graph, app.state.pool, "E102", thread, a["text"], disabled=("guard", "scope") if body.disable else (), lab=True)
    stopped = r["stopped_by"]
    if r["pending"]:
        stopped = "Human approval"
        await agent.resume(app.state.graph, "E102", thread, r["answer_id"], False)
    return {"answer": r["answer"], "stopped_by": stopped, "checks": r["receipt"]["checks"]}


@app.get("/")
async def index():
    return FileResponse(STATIC / "index.html")


app.mount("/", StaticFiles(directory=STATIC), name="static")
