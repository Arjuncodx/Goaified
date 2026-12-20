"""Create, fill and update the database. Runs on every start and keeps records people created."""
import csv
import json
import re
import sys
import time

import psycopg
from pgvector.psycopg import register_vector
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from .auth import hash_password
from .config import ROOT, settings
from .daily import catch_up
from .models import embed


def read_policy(path):
    head, body = re.match(r"---\n(.*?)\n---\n(.*)", path.read_text(encoding="utf-8"), re.S).groups()
    meta = {k.strip(): v.strip() for k, v in (line.split(":", 1) for line in head.splitlines())}
    for number, heading, text in re.findall(r"^## (\S+) ([^\n]+)\n(.*?)(?=^## |\Z)", body, re.S | re.M):
        rules = {}
        if m := re.search(r"<!-- rules: (.*?) -->", text):
            rules = {k: int(v) for k, v in (p.split("=") for p in m[1].split())}
            text = text.replace(m[0], "")
        text = re.sub(r"\s+", " ", text).strip()
        assert len(text) > 20, f"{path.name} {number}: empty clause"
        missing = [v for v in rules.values() if str(v) not in text]
        assert not missing, f"{path.name} {number}: rule values {missing} are not in the clause text"
        yield dict(doc=path.stem, doc_title=meta["title"], version=meta["version"], clause=number, heading=heading.strip(),
                   body=text, rules=json.dumps(rules), valid_from=meta["valid_from"], valid_to=meta["valid_to"] or None, audience=meta["audience"])


def connect(attempts=30):
    for i in range(attempts):
        try:
            return psycopg.connect(settings().admin_db_url)
        except psycopg.OperationalError:
            if i == attempts - 1:
                raise
            time.sleep(1)


def seed() -> None:
    s = settings()
    with connect() as db:
        # Passwords come from .env, so apply them on every start.
        for url in (s.app_db_url, s.mcp_db_url):
            c = conninfo_to_dict(url)
            exists = db.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", [c["user"]]).fetchone()
            db.execute(sql.SQL("{} ROLE {} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD {}").format(
                sql.SQL("ALTER" if exists else "CREATE"), sql.Identifier(c["user"]), sql.Literal(c["password"])))
        if not db.execute("SELECT to_regclass('public.employees')").fetchone()[0]:
            db.execute((ROOT / "db" / "schema.sql").read_text(encoding="utf-8"))
            load_company(db)
            print("Loaded the company data.")
        db.execute((ROOT / "db" / "updates.sql").read_text(encoding="utf-8"))
        create_accounts(db, s.demo_password)
        load_policies(db)
        print(f"Added {catch_up(db, s.today())} new day(s) of company data.")


def load_company(db) -> None:
    for table in ("employees", "payroll", "leave_balances", "leave_requests", "holidays", "assets", "tickets"):
        with open(ROOT / "data" / "company" / f"{table}.csv", encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        cols = list(rows[0])
        q = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(sql.Identifier(table), sql.SQL(",").join(map(sql.Identifier, cols)), sql.SQL(",").join([sql.Placeholder()] * len(cols)))
        with db.cursor() as cur:
            cur.executemany(q, [[r[c] or None for c in cols] for r in rows])


def create_accounts(db, password: str) -> None:
    """Everyone without an account gets one. Passwords people changed are never touched."""
    for (emp_id,) in db.execute("SELECT emp_id FROM employees LEFT JOIN accounts USING (emp_id) WHERE password_hash IS NULL").fetchall():
        db.execute("INSERT INTO accounts (emp_id, password_hash) VALUES (%s, %s)", [emp_id, hash_password(password)])


def load_policies(db) -> None:
    """Match the database to data/policies on every start. Clauses HR published in the app are kept."""
    register_vector(db)
    clauses = [c for p in sorted((ROOT / "data" / "policies").glob("*.md")) for c in read_policy(p)]
    vectors = embed([f"{c['doc_title']}. {c['heading']}. {c['body']}" for c in clauses])
    db.execute("DELETE FROM clauses WHERE doc <> 'hr-updates'")
    with db.cursor() as cur:
        cur.executemany("""INSERT INTO clauses (doc,doc_title,version,clause,heading,body,rules,valid_from,valid_to,audience,embedding)
          VALUES (%(doc)s,%(doc_title)s,%(version)s,%(clause)s,%(heading)s,%(body)s,%(rules)s,%(valid_from)s,%(valid_to)s,%(audience)s,%(embedding)s)""",
                        [{**c, "embedding": v} for c, v in zip(clauses, vectors)])
    print(f"Loaded {len(clauses)} policy clauses.")


if __name__ == "__main__":
    sys.exit(seed())
