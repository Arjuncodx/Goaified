-- Runs on every start, so a pulled change reaches an existing database. Every statement must be safe to repeat.
ALTER TABLE answers ADD COLUMN IF NOT EXISTS topic text NOT NULL DEFAULT '';
ALTER TABLE answers ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'answered';

-- HR sees ticket totals, never what a person wrote.
CREATE OR REPLACE FUNCTION ticket_totals(since date) RETURNS TABLE (category text, raised int, still_open int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT category, count(*)::int, (count(*) FILTER (WHERE status = 'open'))::int FROM tickets
     WHERE created_at >= since AND my_role() IN ('hr', 'it') GROUP BY category ORDER BY 2 DESC $$;
REVOKE EXECUTE ON FUNCTION ticket_totals(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ticket_totals(date) TO staffdesk_mcp;

-- IT staff work the ticket queue: they see who raised a ticket and may change its status, nothing else.
CREATE OR REPLACE FUNCTION ticket_queue() RETURNS TABLE (id int, subject text, description text, category text, priority text, status text, created date, name text, team text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT t.id, t.subject, t.description, t.category, t.priority, t.status, t.created_at::date, e.name, e.team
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
