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
