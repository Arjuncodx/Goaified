-- Runs on every start, so a pulled change reaches an existing database. Every statement must be safe to repeat.
ALTER TABLE answers ADD COLUMN IF NOT EXISTS topic text NOT NULL DEFAULT '';
ALTER TABLE answers ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'answered';

-- New company data arrives every day (staffdesk/daily.py). Dates follow Indian time.
ALTER DATABASE staffdesk SET timezone = 'Asia/Kolkata';
SET timezone = 'Asia/Kolkata';
CREATE TABLE IF NOT EXISTS company_days (day date PRIMARY KEY, added_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS question_counts (day date, topic text, asked int NOT NULL, missed int NOT NULL, PRIMARY KEY (day, topic));
GRANT SELECT ON question_counts, company_days TO staffdesk_app;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
CREATE OR REPLACE FUNCTION note_resolved() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN
       IF NEW.status <> 'resolved' THEN NEW.resolved_at := NULL;
       ELSIF OLD.status <> 'resolved' THEN NEW.resolved_at := coalesce(NEW.resolved_at, now()); END IF;
       RETURN NEW;
     END $$;
CREATE OR REPLACE TRIGGER ticket_resolved BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION note_resolved();

-- HR sees ticket totals, never what a person wrote.
CREATE OR REPLACE FUNCTION ticket_totals(since date) RETURNS TABLE (category text, raised int, still_open int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT category, count(*)::int, (count(*) FILTER (WHERE status = 'open'))::int FROM tickets
     WHERE created_at >= since AND my_role() IN ('hr', 'it') GROUP BY category ORDER BY 2 DESC $$;
REVOKE EXECUTE ON FUNCTION ticket_totals(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ticket_totals(date) TO staffdesk_mcp;

-- IT staff work the ticket queue: they see who raised a ticket and may change its status, nothing else.
DROP FUNCTION IF EXISTS ticket_queue();
CREATE FUNCTION ticket_queue() RETURNS TABLE (id int, subject text, description text, category text, priority text, status text, created date, resolved date, name text, team text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT t.id, t.subject, t.description, t.category, t.priority, t.status, t.created_at::date, t.resolved_at::date, e.name, e.team
     FROM tickets t JOIN employees e USING (emp_id) WHERE my_role() = 'it' $$;
CREATE OR REPLACE FUNCTION device_list() RETURNS TABLE (asset_tag text, kind text, model text, assigned_on date, warranty_until date, name text, team text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT a.asset_tag, a.kind, a.model, a.assigned_on, a.warranty_until, e.name, e.team
     FROM assets a JOIN employees e USING (emp_id) WHERE my_role() = 'it' $$;
REVOKE EXECUTE ON FUNCTION ticket_queue(), device_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ticket_queue(), device_list() TO staffdesk_mcp;
DROP POLICY IF EXISTS work_ticket ON tickets;
CREATE POLICY work_ticket ON tickets FOR UPDATE USING (my_role() = 'it') WITH CHECK (status IN ('open', 'in progress', 'resolved'));
GRANT UPDATE (status) ON tickets TO staffdesk_mcp;

-- Sign-in. Passwords are stored only as salted scrypt hashes, and sessions only as a hash of the browser's cookie.
CREATE TABLE IF NOT EXISTS accounts (
  emp_id text PRIMARY KEY REFERENCES employees, password_hash text NOT NULL,
  failed int NOT NULL DEFAULT 0, locked_until timestamptz, last_sign_in timestamptz);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, emp_id text NOT NULL REFERENCES accounts ON DELETE CASCADE, expires_at timestamptz NOT NULL);
-- The web service has no grant on these tables or on employees. It can only call these functions.
CREATE OR REPLACE FUNCTION account_for(login text) RETURNS TABLE (emp_id text, password_hash text, locked boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT a.emp_id, a.password_hash, coalesce(a.locked_until > now(), false) FROM accounts a JOIN employees e USING (emp_id)
     WHERE lower(e.email) = lower(trim(login)) OR lower(e.emp_id) = lower(trim(login)) $$;
CREATE OR REPLACE FUNCTION sign_in_failed(who text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE accounts SET failed = CASE WHEN failed >= 4 THEN 0 ELSE failed + 1 END,
       locked_until = CASE WHEN failed >= 4 THEN now() + interval '5 minutes' ELSE locked_until END WHERE emp_id = who $$;
CREATE OR REPLACE FUNCTION start_session(who text, token text, hours int) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ DELETE FROM sessions WHERE expires_at < now();
     UPDATE accounts SET failed = 0, locked_until = NULL, last_sign_in = now() WHERE emp_id = who;
     INSERT INTO sessions VALUES (token, who, now() + make_interval(hours => hours)) $$;
CREATE OR REPLACE FUNCTION session_user_for(token text) RETURNS TABLE (emp_id text, name text, title text, role text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT e.emp_id, e.name, e.title, e.role FROM sessions s JOIN employees e USING (emp_id) WHERE s.token_hash = token AND s.expires_at > now() $$;
CREATE OR REPLACE FUNCTION end_session(token text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ DELETE FROM sessions WHERE token_hash = token $$;
-- A new password signs the person out everywhere else.
CREATE OR REPLACE FUNCTION set_password(who text, new_hash text, keep text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE accounts SET password_hash = new_hash WHERE emp_id = who; DELETE FROM sessions WHERE emp_id = who AND token_hash <> keep $$;
REVOKE EXECUTE ON FUNCTION account_for(text), sign_in_failed(text), start_session(text, text, int), session_user_for(text), end_session(text), set_password(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_for(text), sign_in_failed(text), start_session(text, text, int), session_user_for(text), end_session(text), set_password(text, text, text) TO staffdesk_app;

-- A person's own record with their manager's name, which row-level security would otherwise hide.
CREATE OR REPLACE FUNCTION my_profile() RETURNS TABLE (emp_id text, name text, team text, title text, location text, joined_on date, manager text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT e.emp_id, e.name, e.team, e.title, e.location, e.joined_on, m.name FROM employees e LEFT JOIN employees m ON m.emp_id = e.manager_id WHERE e.emp_id = me() $$;
REVOKE EXECUTE ON FUNCTION my_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_profile() TO staffdesk_mcp;
