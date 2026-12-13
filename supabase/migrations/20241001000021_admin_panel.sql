-- ============================================================
-- MIGRATION: What the rebuilt admin panel needs
--
-- 1. Cities can be retired
-- 2. Gold can't go below zero
-- 3. Freeing a ship and resetting the game, each in one transaction
-- 4. Cleanup: price overrides, map bounds, audit log
--
-- Applying this doesn't clear any game data. reset_game() does, when called.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Cities are retired, not deleted, because past trades refer to them
-- ------------------------------------------------------------
ALTER TABLE cities ADD COLUMN active BOOLEAN NOT NULL DEFAULT true;

-- Every city has a price for every item, including retired ones. Otherwise an
-- item that is brought back has no price in cities added while it was retired.
CREATE OR REPLACE FUNCTION public.generate_price_sheets_for_city()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    INSERT INTO price_sheets (city_id, item_id, price)
    SELECT NEW.id, i.id, i.base_price FROM items i;
    RETURN NEW;
END;
$$;

INSERT INTO price_sheets (city_id, item_id, price)
SELECT c.id, i.id, i.base_price FROM cities c CROSS JOIN items i
ON CONFLICT (city_id, item_id) DO NOTHING;

-- New players live in Katu. If it was renamed or retired, they used to get no
-- home port or a retired one. The rest is unchanged from migration 016.
CREATE OR REPLACE FUNCTION public.handle_new_user_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    default_city_id UUID;
    v_username TEXT;
BEGIN
    IF OLD.email_confirmed_at IS NOT NULL OR NEW.email_confirmed_at IS NULL THEN
        RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM players WHERE id = NEW.id) THEN
        RETURN NEW;
    END IF;

    SELECT id INTO default_city_id FROM cities WHERE active ORDER BY (name = 'Katu') DESC, name LIMIT 1;

    v_username := COALESCE(
        NULLIF(btrim(NEW.raw_user_meta_data ->> 'username'), ''),
        split_part(NEW.email, '@', 1)
    );
    IF EXISTS (SELECT 1 FROM players WHERE username = v_username) THEN
        v_username := v_username || '-' || left(replace(NEW.id::text, '-', ''), 6);
    END IF;

    -- The ship, factory and gold come from onboarding
    INSERT INTO players (id, email, username, gold, home_port_id, onboarding_complete)
    VALUES (NEW.id, NEW.email, v_username, 100, default_city_id, false);
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- 2. Gold stops at zero, like items already do
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adjust_player_gold(p_player_id UUID, p_delta NUMERIC)
RETURNS NUMERIC
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_gold NUMERIC;
BEGIN
    UPDATE players SET gold = GREATEST(gold + p_delta, 0)
     WHERE id = p_player_id
    RETURNING gold INTO v_gold;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Player not found' USING ERRCODE = 'GM404';
    END IF;
    RETURN v_gold;
END;
$$;

-- ------------------------------------------------------------
-- 3a. free_ship
-- Cancels a ship's trip and docks it at home with its cargo aboard.
-- ------------------------------------------------------------
CREATE FUNCTION public.free_ship(p_ship_id UUID)
RETURNS SETOF ships
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT status INTO v_status FROM ships WHERE id = p_ship_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ship not found' USING ERRCODE = 'GM404';
    END IF;
    IF v_status = 'READY' THEN
        RAISE EXCEPTION 'This ship is already docked' USING ERRCODE = 'GM400';
    END IF;

    UPDATE transactions SET status = 'FAILED', failure_reason = 'An admin cancelled this trip.'
     WHERE ship_id = p_ship_id AND status = 'PENDING';
    IF EXISTS (SELECT 1 FROM transactions WHERE ship_id = p_ship_id AND status = 'EXECUTING') THEN
        RAISE EXCEPTION 'This ship''s trade is being settled. Try again in a minute.' USING ERRCODE = 'GM400';
    END IF;

    RETURN QUERY UPDATE ships SET status = 'READY' WHERE id = p_ship_id RETURNING *;
END;
$$;

-- ------------------------------------------------------------
-- 3b. reset_game
-- Starts the game over. Keeps accounts, admins, home ports, cities, items,
-- permanent tags (including permanent price overrides) and settings.
-- The order matters: see the comments.
-- ------------------------------------------------------------
CREATE FUNCTION public.reset_game()
RETURNS SETOF game_clock
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    -- No step of a day can start while this runs.
    LOCK TABLE game_day_steps IN EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM game_day_steps WHERE status = 'running' AND alive_at > now() - interval '1 minute') THEN
        RAISE EXCEPTION 'A day is still running. Try again in a minute.' USING ERRCODE = 'GM400';
    END IF;
    DELETE FROM game_day_steps WHERE true; -- Supabase rejects deletes without a WHERE

    -- Players first, so anyone finishing onboarding right now is either wiped or waits.
    UPDATE players SET gold = 0, onboarding_complete = false WHERE true;
    -- Then ships, with their cargo and trades. This waits for cargo being moved,
    -- which may still add to an inventory.
    DELETE FROM ships WHERE true;
    DELETE FROM factories WHERE true;
    DELETE FROM player_inventories WHERE true;

    DELETE FROM city_tags t USING city_tag_assignments a
     WHERE a.tag_id = t.id AND t.is_admin_override AND NOT a.is_permanent;
    DELETE FROM city_tag_assignments WHERE NOT is_permanent;
    UPDATE price_sheets p SET price = i.base_price, demand_setpoint = 1, integral = 0
      FROM items i WHERE i.id = p.item_id;

    RETURN QUERY
    UPDATE game_clock SET current_day = 1, next_day_at = NULL, seconds_left = day_length_minutes * 60
     WHERE id RETURNING *;
END;
$$;

-- Backend (service role) only.
REVOKE ALL ON FUNCTION public.free_ship(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_game()    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_ship(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_game()    TO service_role;

-- ------------------------------------------------------------
-- 4. Cleanup
-- ------------------------------------------------------------

-- A removed price override used to leave its tag behind, so its name couldn't be
-- used again. The tag is now deleted with it.
DELETE FROM city_tag_assignments WHERE NOT active;
DELETE FROM city_tags t
 WHERE t.is_admin_override AND NOT EXISTS (SELECT 1 FROM city_tag_assignments a WHERE a.tag_id = t.id);

-- Map bounds are changed through the backend, like everything else.
DROP POLICY IF EXISTS "Admins can update map config" ON map_config;
DROP POLICY IF EXISTS "Admins can insert map config" ON map_config;
DROP POLICY IF EXISTS "Admins can delete map config" ON map_config;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON map_config FROM anon, authenticated;

-- Removing an admin used to delete the record of everything they did.
ALTER TABLE admin_audit_log DROP CONSTRAINT IF EXISTS admin_audit_log_admin_id_fkey;
