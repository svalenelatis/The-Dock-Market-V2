-- ============================================================
-- MIGRATION: Browser roles can only read
--
-- The browser never writes to game tables: the backend does, with the service
-- role. RLS already blocks browser writes; this removes the grants underneath
-- it as a second layer. SELECT grants are left as they are, including the
-- column-level ones on cities and city_tags.
-- ============================================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- Tables made by later migrations start the same way
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;
