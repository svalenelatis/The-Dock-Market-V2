-- ============================================================
-- MIGRATION: Stagger the cron schedules so jobs don't start in the same minute
--
-- Problem: Migration 014 scheduled transactions hourly at :00 and market +
-- factories every 6 hours at :00, so all three started together at
-- 00:00/06:00/12:00/18:00 and overwrote each other's writes.
--
-- Solution: Keep the same cadence, offset the minute. The backend also runs
-- jobs one at a time now (lib/jobLock.js); this just avoids needless queuing.
-- Only rows still at the migration-014 defaults are changed, so any value an
-- admin has customised is left alone.
--
-- After applying: POST /api/admin/configurations/reload-schedules (or restart
-- the backend) so the running scheduler picks up the new values.
--
-- See docs/playtest-stability-plan.md (D1).
-- ============================================================

UPDATE configurations SET value = '"20 */6 * * *"'::jsonb
 WHERE key = 'cron_market' AND value = '"0 */6 * * *"'::jsonb;

UPDATE configurations SET value = '"40 */6 * * *"'::jsonb
 WHERE key = 'cron_factories' AND value = '"0 */6 * * *"'::jsonb;
