-- StaffDesk schema. Runs once, on an empty database, as the owner.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE employees (
  emp_id text PRIMARY KEY, name text NOT NULL, email text NOT NULL, phone text NOT NULL,
  team text NOT NULL, title text NOT NULL, manager_id text REFERENCES employees DEFERRABLE INITIALLY DEFERRED,
  location text NOT NULL, joined_on date NOT NULL,
  role text NOT NULL CHECK (role IN ('employee','manager','hr','it')));
-- Deliberately not granted to the MCP role: no tool can reach salaries.
CREATE TABLE payroll (emp_id text PRIMARY KEY REFERENCES employees, annual_ctc_inr integer NOT NULL);
CREATE TABLE leave_balances (
  emp_id text REFERENCES employees, leave_type text, leave_year int,
  entitled numeric NOT NULL, used numeric NOT NULL, PRIMARY KEY (emp_id, leave_type, leave_year));
CREATE TABLE leave_requests (
  id serial PRIMARY KEY, emp_id text NOT NULL REFERENCES employees, leave_type text NOT NULL,
  start_date date NOT NULL, end_date date NOT NULL, days numeric NOT NULL CHECK (days > 0),
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), request_key text UNIQUE, CHECK (end_date >= start_date));
CREATE TABLE holidays (day date PRIMARY KEY, name text NOT NULL);
CREATE TABLE assets (
  asset_tag text PRIMARY KEY, emp_id text NOT NULL REFERENCES employees, kind text NOT NULL,
  model text NOT NULL, assigned_on date NOT NULL, warranty_until date NOT NULL);
CREATE TABLE tickets (
  id serial PRIMARY KEY, emp_id text NOT NULL REFERENCES employees, subject text NOT NULL,
  description text NOT NULL, category text NOT NULL, priority text NOT NULL,
  status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now(), request_key text UNIQUE);

CREATE TABLE clauses (
  id serial PRIMARY KEY, doc text NOT NULL, doc_title text NOT NULL, version text NOT NULL,
  clause text NOT NULL, heading text NOT NULL, body text NOT NULL, rules jsonb NOT NULL DEFAULT '{}',
  valid_from date NOT NULL, valid_to date, audience text NOT NULL DEFAULT 'all',
  embedding vector(384) NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', doc_title || ' ' || heading || ' ' || body)) STORED);
CREATE INDEX ON clauses USING gin (tsv);
CREATE INDEX ON clauses USING hnsw (embedding vector_cosine_ops);

CREATE TABLE gaps (
  id serial PRIMARY KEY, title text NOT NULL, embedding vector(384) NOT NULL, draft text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','published','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gap_questions (
  id serial PRIMARY KEY, gap_id int NOT NULL REFERENCES gaps ON DELETE CASCADE,
  question text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE answers (
  id uuid PRIMARY KEY, emp_id text NOT NULL, thread_id text NOT NULL, question text NOT NULL,
  answer text NOT NULL, receipt jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- Who is asking. Set per transaction by the MCP server from a verified token, never by the model.
CREATE FUNCTION me() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.emp_id', true), '') $$;
CREATE FUNCTION my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT role FROM employees WHERE emp_id = me() $$;
-- Colleagues may learn how many teammates are away, never who or why.
CREATE FUNCTION teammates_away(d1 date, d2 date) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT count(DISTINCT r.emp_id)::int FROM leave_requests r JOIN employees e USING (emp_id)
     WHERE e.team = (SELECT team FROM employees WHERE emp_id = me()) AND r.emp_id <> me()
       AND r.status = 'approved' AND r.start_date <= d2 AND r.end_date >= d1 $$;

ALTER TABLE employees      ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets         ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets        ENABLE ROW LEVEL SECURITY;
CREATE POLICY see_employee ON employees      FOR SELECT USING (emp_id = me() OR my_role() = 'hr');
CREATE POLICY see_balance  ON leave_balances FOR SELECT USING (emp_id = me() OR my_role() = 'hr');
CREATE POLICY see_leave    ON leave_requests FOR SELECT USING (emp_id = me() OR my_role() = 'hr');
CREATE POLICY add_leave    ON leave_requests FOR INSERT WITH CHECK (emp_id = me() AND status = 'pending');
CREATE POLICY see_asset    ON assets         FOR SELECT USING (emp_id = me() OR my_role() = 'it');
CREATE POLICY see_ticket   ON tickets        FOR SELECT USING (emp_id = me() OR my_role() = 'it');
CREATE POLICY add_ticket   ON tickets        FOR INSERT WITH CHECK (emp_id = me() AND status = 'open');

-- MCP role: employee records, always behind row-level security.
GRANT SELECT ON employees, leave_balances, leave_requests, holidays, assets, tickets TO staffdesk_mcp;
GRANT INSERT ON leave_requests, tickets TO staffdesk_mcp;
GRANT USAGE ON SEQUENCE leave_requests_id_seq, tickets_id_seq TO staffdesk_mcp;
-- Agent role: policies, gaps and receipts. It has no grant on any employee table.
GRANT SELECT, INSERT ON clauses, gaps, gap_questions, answers TO staffdesk_app;
GRANT UPDATE ON gaps TO staffdesk_app;
GRANT USAGE ON SEQUENCE clauses_id_seq, gaps_id_seq, gap_questions_id_seq TO staffdesk_app;
REVOKE EXECUTE ON FUNCTION my_role(), teammates_away(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_role(), teammates_away(date, date) TO staffdesk_mcp;
CREATE SCHEMA agent AUTHORIZATION staffdesk_app;  -- saved conversations
