-- ============================================================
-- MIGRATION: Every function sets its search_path
--
-- Supabase's linter warns about functions without one (a low risk here, since
-- neither runs as its owner). The other functions already set it.
-- ============================================================

ALTER FUNCTION public.generate_price_sheets_for_item() SET search_path = public;
ALTER FUNCTION public.update_updated_at_column() SET search_path = public;
