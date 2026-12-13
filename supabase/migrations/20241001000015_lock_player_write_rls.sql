-- ============================================================
-- MIGRATION: Make players, ships, transactions and factories read-only for clients
--
-- Problem: Migration 002 created permissive "own row" write policies on these
-- tables. Any signed-in player could call Supabase directly from the browser
-- and set their own gold, create ships/factories, or forge transactions.
--
-- Solution: Drop the write policies and revoke DML from anon/authenticated.
-- SELECT policies are kept. All game writes go through the Express backend
-- with the service role key, which bypasses RLS and is unaffected.
--
-- Also drops the "System can insert audit logs" policy (WITH CHECK (true)),
-- which let any client insert rows into admin_audit_log. The service role
-- keeps full access via its own policy.
--
-- See docs/playtest-stability-plan.md (S1, S3).
-- ============================================================

-- === Players ===
DROP POLICY IF EXISTS "Users can update own player profile" ON players;
DROP POLICY IF EXISTS "Users can insert own player profile" ON players;

-- === Ships ===
DROP POLICY IF EXISTS "Users can modify own ships" ON ships;

-- === Transactions ===
DROP POLICY IF EXISTS "Users can modify own transactions" ON transactions;

-- === Factories ===
DROP POLICY IF EXISTS "Users can modify own factories" ON factories;

-- === Admin audit log ===
DROP POLICY IF EXISTS "System can insert audit logs" ON admin_audit_log;

-- === Revoke direct DML grants ===
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.players      FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ships        FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.transactions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.factories    FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.admin_audit_log FROM anon, authenticated;

-- Inventory tables were locked for `authenticated` in migration 005; also cover `anon`.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.player_inventories FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ship_inventories   FROM anon;
