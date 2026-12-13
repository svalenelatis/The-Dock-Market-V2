-- ============================================================
-- MIGRATION: Atomic gold and inventory adjustment functions
--
-- Problem: The daily handler read gold/inventory, computed new values in
-- memory, then wrote absolute values back (and deleted + re-inserted whole
-- inventories). Any concurrent write in between was silently overwritten, and
-- a failure between delete and insert wiped the inventory.
--
-- Solution: Apply changes as deltas in a single SQL statement each. Inventory
-- rows are upserted on their UNIQUE key and removed when they reach zero.
--
-- These functions are for the backend only (service role). EXECUTE is revoked
-- from client roles.
--
-- See docs/playtest-stability-plan.md (D2, D3).
-- ============================================================

-- Add (or subtract, with a negative delta) gold. Returns the new balance.
CREATE OR REPLACE FUNCTION public.adjust_player_gold(p_player_id UUID, p_delta NUMERIC)
RETURNS NUMERIC
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_gold NUMERIC;
BEGIN
    UPDATE players
       SET gold = gold + p_delta
     WHERE id = p_player_id
    RETURNING gold INTO v_gold;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Player % not found', p_player_id;
    END IF;

    RETURN v_gold;
END;
$$;

-- Add/subtract quantity of an item in a player's inventory.
-- The result is clamped at 0, and rows at 0 are deleted. Returns the new quantity.
CREATE OR REPLACE FUNCTION public.adjust_player_item(p_player_id UUID, p_item_name TEXT, p_delta INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_qty INTEGER;
BEGIN
    INSERT INTO player_inventories (player_id, item_name, quantity)
    VALUES (p_player_id, p_item_name, GREATEST(p_delta, 0))
    ON CONFLICT (player_id, item_name)
    DO UPDATE SET quantity = GREATEST(player_inventories.quantity + p_delta, 0)
    RETURNING quantity INTO v_qty;

    IF v_qty = 0 THEN
        DELETE FROM player_inventories
         WHERE player_id = p_player_id AND item_name = p_item_name AND quantity = 0;
    END IF;

    RETURN v_qty;
END;
$$;

-- Add/subtract quantity of an item in a ship's hold.
-- The result is clamped at 0, and rows at 0 are deleted. Returns the new quantity.
CREATE OR REPLACE FUNCTION public.adjust_ship_item(p_ship_id UUID, p_item_name TEXT, p_delta INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_qty INTEGER;
BEGIN
    INSERT INTO ship_inventories (ship_id, item_name, quantity)
    VALUES (p_ship_id, p_item_name, GREATEST(p_delta, 0))
    ON CONFLICT (ship_id, item_name)
    DO UPDATE SET quantity = GREATEST(ship_inventories.quantity + p_delta, 0)
    RETURNING quantity INTO v_qty;

    IF v_qty = 0 THEN
        DELETE FROM ship_inventories
         WHERE ship_id = p_ship_id AND item_name = p_item_name AND quantity = 0;
    END IF;

    RETURN v_qty;
END;
$$;

-- Backend (service role) only.
REVOKE ALL ON FUNCTION public.adjust_player_gold(UUID, NUMERIC)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_player_item(UUID, TEXT, INTEGER)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_ship_item(UUID, TEXT, INTEGER)    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_player_gold(UUID, NUMERIC)       TO service_role;
GRANT EXECUTE ON FUNCTION public.adjust_player_item(UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.adjust_ship_item(UUID, TEXT, INTEGER)   TO service_role;
