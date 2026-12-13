-- ============================================================
-- MIGRATION: The Storm-Wrecked event tag
--
-- It was in the original design data but never reached the game. The same as
-- in seed.sql, which fills a new database after this, so only a game that
-- already has cities gets it here.
-- ============================================================

INSERT INTO city_tags (name, description, effects, can_be_permanent, can_be_event)
SELECT 'Storm-Wrecked', 'This island was recently hit by a storm, and is rebuilding.',
       '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Tools": 0.3}, "tags": {"Raw Materials": 0.3, "Manufactured Goods": 0.3}}}', false, true
 WHERE EXISTS (SELECT 1 FROM cities)
ON CONFLICT (name) DO NOTHING;
