-- ============================================================
-- MIGRATION: One game clock
--
-- Trades, city tags and game jobs use numbered game days instead of dates and
-- separate schedules. Real time only decides when the next day starts.
--
-- THIS CLEARS DATA. Old dates have no matching day number, so it deletes all
-- trades and temporary city tags, and returns every ship to port with its
-- cargo aboard. Players keep their gold, items, ships and factories.
-- ============================================================

-- ------------------------------------------------------------
-- 1. The clock. Always exactly one row.
-- Running: next_day_at is set. Paused: seconds_left is set instead.
-- ------------------------------------------------------------
CREATE TABLE game_clock (
    id                 BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    current_day        INTEGER NOT NULL DEFAULT 1 CHECK (current_day >= 1),
    day_length_minutes INTEGER NOT NULL DEFAULT 1440 CHECK (day_length_minutes BETWEEN 1 AND 43200),
    next_day_at        TIMESTAMPTZ,
    seconds_left       INTEGER CHECK (seconds_left >= 0),
    CONSTRAINT running_or_paused CHECK ((next_day_at IS NULL) <> (seconds_left IS NULL))
);
INSERT INTO game_clock (next_day_at) VALUES (now() + interval '1 day');

ALTER TABLE game_clock ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view the clock" ON game_clock FOR SELECT USING (true);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON game_clock FROM anon, authenticated;

-- ------------------------------------------------------------
-- 2. What ran on each day. Backend only.
--   waiting -> running -> done, failed (it stopped with an error),
--   or interrupted (the server stopped while it ran)
-- alive_at is updated while a step runs, so another server can tell a slow step
-- from an interrupted one.
-- ------------------------------------------------------------
CREATE TABLE game_day_steps (
    day         INTEGER NOT NULL,
    step        TEXT NOT NULL CHECK (step IN ('market', 'trades', 'factories')),
    status      TEXT NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting', 'running', 'done', 'failed', 'interrupted')),
    started_at  TIMESTAMPTZ,
    alive_at    TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    result      JSONB,
    PRIMARY KEY (day, step)
);
ALTER TABLE game_day_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON game_day_steps FROM anon, authenticated;

-- ------------------------------------------------------------
-- 3. Clock functions. Each is one locked update, so two servers or two admins
-- can't start the same day twice.
-- ------------------------------------------------------------

-- Start the next day and queue its steps. Returns the new day, or NULL if it
-- isn't due.
-- p_from_day: for an admin starting it early. It must be the current day, so a
-- double click can't skip two days. A paused clock stays paused.
CREATE FUNCTION public.start_next_day(p_from_day INTEGER DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_day INTEGER;
BEGIN
    UPDATE game_clock SET
        current_day = current_day + 1,
        seconds_left = CASE WHEN next_day_at IS NULL THEN day_length_minutes * 60 END,
        next_day_at = CASE
            WHEN next_day_at IS NULL THEN NULL
            -- On time: keep to the schedule, so days don't slowly drift later.
            WHEN p_from_day IS NULL AND now() - next_day_at < interval '1 minute'
                THEN next_day_at + make_interval(mins => day_length_minutes)
            -- Early, or late after downtime: a full day from now. Missed days are skipped.
            ELSE now() + make_interval(mins => day_length_minutes)
        END
     WHERE CASE WHEN p_from_day IS NULL THEN next_day_at <= now() ELSE current_day = p_from_day END
    RETURNING current_day INTO v_day;

    IF v_day IS NULL THEN
        IF p_from_day IS NOT NULL THEN
            RAISE EXCEPTION 'Day % is already over', p_from_day USING ERRCODE = 'GM400';
        END IF;
        RETURN NULL;
    END IF;

    INSERT INTO game_day_steps (day, step) VALUES (v_day, 'market'), (v_day, 'trades'), (v_day, 'factories');
    RETURN v_day;
END;
$$;

CREATE FUNCTION public.pause_clock()
RETURNS SETOF game_clock
LANGUAGE sql
SET search_path = public
AS $$
    UPDATE game_clock SET
        seconds_left = COALESCE(seconds_left, GREATEST(0, ceil(EXTRACT(EPOCH FROM next_day_at - now())))::INTEGER),
        next_day_at = NULL
     WHERE id -- Supabase rejects updates without a WHERE
    RETURNING *;
$$;

CREATE FUNCTION public.resume_clock()
RETURNS SETOF game_clock
LANGUAGE sql
SET search_path = public
AS $$
    UPDATE game_clock SET
        next_day_at = COALESCE(next_day_at, now() + make_interval(secs => seconds_left)),
        seconds_left = NULL
     WHERE id -- Supabase rejects updates without a WHERE
    RETURNING *;
$$;

-- The time already spent in the current day still counts. If the day is now
-- shorter than that, the next one is due immediately.
CREATE FUNCTION public.set_day_length(p_minutes INTEGER)
RETURNS SETOF game_clock
LANGUAGE sql
SET search_path = public
AS $$
    UPDATE game_clock SET
        next_day_at = CASE WHEN next_day_at IS NOT NULL
            THEN GREATEST(now(), next_day_at + make_interval(mins => p_minutes - day_length_minutes)) END,
        seconds_left = CASE WHEN seconds_left IS NOT NULL
            THEN GREATEST(0, seconds_left + (p_minutes - day_length_minutes) * 60) END,
        day_length_minutes = p_minutes
     WHERE id -- Supabase rejects updates without a WHERE
    RETURNING *;
$$;

-- ------------------------------------------------------------
-- 4. Trades and temporary tags use day numbers
-- ------------------------------------------------------------
DELETE FROM transactions;
UPDATE ships SET status = 'READY' WHERE status <> 'READY';
ALTER TABLE transactions DROP COLUMN scheduled_date;
ALTER TABLE transactions ADD COLUMN arrives_on_day INTEGER NOT NULL;
CREATE INDEX idx_transactions_arrives_on_day ON transactions(arrives_on_day) WHERE status = 'PENDING';

-- A temporary tag affects prices up to and including expires_on_day.
DELETE FROM city_tag_assignments WHERE NOT is_permanent;
ALTER TABLE city_tag_assignments DROP COLUMN expires_at;
ALTER TABLE city_tag_assignments ADD COLUMN expires_on_day INTEGER;
ALTER TABLE city_tag_assignments ADD CONSTRAINT temporary_tags_expire
    CHECK (is_permanent = (expires_on_day IS NULL));

DELETE FROM configurations WHERE key LIKE 'cron\_%';

-- ------------------------------------------------------------
-- 5. dispatch_ship works out the arrival day itself
-- The rest is unchanged from migration 019.
-- ------------------------------------------------------------
DROP FUNCTION public.dispatch_ship(UUID, UUID, UUID, TEXT, JSONB, DATE, INTEGER);

CREATE FUNCTION public.dispatch_ship(
    p_player_id        UUID,
    p_ship_id          UUID,
    p_target_city_id   UUID,
    p_transaction_type TEXT,
    p_actions          JSONB,
    p_travel_days      INTEGER,
    p_cargo            INTEGER
)
RETURNS TABLE (transaction_id UUID, arrival_day INTEGER)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_used INTEGER;
BEGIN
    UPDATE ships SET status = 'TRAVELING'
     WHERE id = p_ship_id AND player_id = p_player_id AND status = 'READY';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This ship is not docked' USING ERRCODE = 'GM400';
    END IF;

    SELECT COALESCE(SUM(quantity), 0) INTO v_used FROM ship_inventories WHERE ship_id = p_ship_id;
    IF v_used <> p_cargo THEN
        RAISE EXCEPTION 'The cargo on this ship just changed. Check the trade and try again.' USING ERRCODE = 'GM400';
    END IF;

    RETURN QUERY
    INSERT INTO transactions (player_id, ship_id, transaction_type, actions, target_city_id, arrives_on_day, status)
    SELECT p_player_id, p_ship_id, p_transaction_type, p_actions, p_target_city_id, c.current_day + p_travel_days, 'PENDING'
      FROM game_clock c
    RETURNING id, arrives_on_day;
END;
$$;

-- Backend (service role) only.
REVOKE ALL ON FUNCTION public.start_next_day(INTEGER)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pause_clock()            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resume_clock()           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_day_length(INTEGER)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_ship(UUID, UUID, UUID, TEXT, JSONB, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_next_day(INTEGER)  TO service_role;
GRANT EXECUTE ON FUNCTION public.pause_clock()            TO service_role;
GRANT EXECUTE ON FUNCTION public.resume_clock()           TO service_role;
GRANT EXECUTE ON FUNCTION public.set_day_length(INTEGER)  TO service_role;
GRANT EXECUTE ON FUNCTION public.dispatch_ship(UUID, UUID, UUID, TEXT, JSONB, INTEGER, INTEGER) TO service_role;
