"""Policy search: meaning and keywords, merged by rank, then reranked. Filtered by date and audience first."""
import asyncio
from datetime import date

from .models import embed, rerank

# Reranker scores, measured on our own questions: unanswerable ones score -9 or lower.
ANSWERABLE = -7.0  # below this, say we don't know
CERTAIN = 0.0      # between the two, say it is only the closest policy

_SQL = """
WITH allowed AS (SELECT * FROM clauses WHERE valid_from <= %(on)s AND (valid_to IS NULL OR valid_to >= %(on)s) AND audience = ANY(%(aud)s)),
q AS (SELECT replace(plainto_tsquery('english', %(text)s)::text, '&', '|')::tsquery AS ts),
v AS (SELECT id, row_number() OVER (ORDER BY embedding <=> %(vec)s) AS r FROM allowed ORDER BY embedding <=> %(vec)s LIMIT 15),
k AS (SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, q.ts) DESC) AS r FROM allowed, q WHERE tsv @@ q.ts ORDER BY r LIMIT 15)
SELECT a.id, doc, doc_title, version, clause, heading, body, rules, valid_from, valid_to
FROM allowed a LEFT JOIN v USING (id) LEFT JOIN k USING (id) WHERE v.id IS NOT NULL OR k.id IS NOT NULL
ORDER BY COALESCE(1.0/(60+v.r),0) + COALESCE(1.0/(60+k.r),0) DESC LIMIT 10"""


async def search(pool, text: str, on: date, role: str, keep: int = 3) -> list[dict]:
    vec = (await asyncio.to_thread(embed, [text]))[0]
    async with pool.connection() as db:
        hits = await (await db.execute(_SQL, {"on": on, "aud": ["all", "hr"] if role == "hr" else ["all"], "text": text, "vec": vec})).fetchall()
    scores = await asyncio.to_thread(rerank, text, [f"{h['doc_title']}. {h['heading']}. {h['body']}" for h in hits])
    ranked = sorted(({**h, "score": s} for h, s in zip(hits, scores)), key=lambda h: -h["score"])
    return ranked[:keep]


async def whole_document(pool, doc: str) -> list[dict]:
    async with pool.connection() as db:
        return [{**h, "score": 9.0} for h in await (await db.execute("SELECT id, doc, doc_title, version, clause, heading, body, rules, valid_from, valid_to FROM clauses WHERE doc=%s ORDER BY clause", [doc])).fetchall()]


async def rule_clauses(pool, on: date, keys: list[str]) -> list[dict]:
    """The clauses in force on a date that carry the named numbers, such as the notice period."""
    async with pool.connection() as db:
        return await (await db.execute("SELECT id, doc, doc_title, version, clause, heading, body, rules, valid_from, valid_to FROM clauses WHERE rules ?| %s AND valid_from <= %s AND (valid_to IS NULL OR valid_to >= %s) ORDER BY clause", [keys, on, on])).fetchall()
