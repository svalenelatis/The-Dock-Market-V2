-- ============================================================
-- MIGRATION: Safe transfers, dispatch and onboarding; trade results
--
-- 1. Three functions that each do a whole player action in one database
--    transaction, so a double click or a failure halfway can't duplicate or
--    lose anything.
-- 2. transactions.results and transactions.failure_reason, so a trade records
--    what actually happened.
-- 3. factories.input_requirements is always a list of { item, quantity }.
-- 4. The max_trade_actions setting.
--
-- Error codes raised here are read by backend/lib/errors.js. The messages are
-- shown to players.
--   GM400: the action isn't allowed
--   GM404: something doesn't exist, or belongs to someone else
-- ============================================================

-- ------------------------------------------------------------
-- 1a. transfer_item
-- Moves items between a player's inventory and their docked ships.
-- A NULL ship means the player's inventory.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transfer_item(
    p_player_id UUID,
    p_item_name TEXT,
    p_quantity  INTEGER,
    p_from_ship UUID,
    p_to_ship   UUID
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_ship_id  UUID;
    v_ship     ships%ROWTYPE;
    v_capacity INTEGER;
    v_used     INTEGER;
BEGIN
    IF p_quantity IS NULL OR p_quantity < 1 THEN
        RAISE EXCEPTION 'Quantity must be a positive whole number' USING ERRCODE = 'GM400';
    END IF;
    IF p_from_ship IS NOT DISTINCT FROM p_to_ship THEN
        RAISE EXCEPTION 'Choose two different places to move cargo between' USING ERRCODE = 'GM400';
    END IF;

    -- Lock the ships in a fixed order. They can't leave port or take on other
    -- cargo until this transfer is finished.
    FOR v_ship_id IN
        SELECT s FROM unnest(ARRAY[p_from_ship, p_to_ship]) AS s WHERE s IS NOT NULL ORDER BY s
    LOOP
        SELECT * INTO v_ship FROM ships WHERE id = v_ship_id AND player_id = p_player_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Ship not found' USING ERRCODE = 'GM404';
        END IF;
        IF v_ship.status <> 'READY' THEN
            RAISE EXCEPTION '% must be docked to move cargo', v_ship.name USING ERRCODE = 'GM400';
        END IF;
        IF v_ship_id = p_to_ship THEN
            v_capacity := v_ship.cargo_capacity;
        END IF;
    END LOOP;

    IF p_to_ship IS NOT NULL THEN
        SELECT COALESCE(SUM(quantity), 0) INTO v_used FROM ship_inventories WHERE ship_id = p_to_ship;
        IF v_used + p_quantity > v_capacity THEN
            RAISE EXCEPTION 'Not enough cargo space: % of % used', v_used, v_capacity USING ERRCODE = 'GM400';
        END IF;
    END IF;

    -- Take from the source. The quantity check is part of the update, so two
    -- simultaneous transfers can't both take the same items.
    IF p_from_ship IS NULL THEN
        UPDATE player_inventories SET quantity = quantity - p_quantity
         WHERE player_id = p_player_id AND item_name = p_item_name AND quantity >= p_quantity;
    ELSE
        UPDATE ship_inventories SET quantity = quantity - p_quantity
         WHERE ship_id = p_from_ship AND item_name = p_item_name AND quantity >= p_quantity;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not enough % to move', p_item_name USING ERRCODE = 'GM400';
    END IF;

    IF p_from_ship IS NULL THEN
        DELETE FROM player_inventories WHERE player_id = p_player_id AND item_name = p_item_name AND quantity = 0;
    ELSE
        DELETE FROM ship_inventories WHERE ship_id = p_from_ship AND item_name = p_item_name AND quantity = 0;
    END IF;

    -- Give to the destination.
    IF p_to_ship IS NULL THEN
        PERFORM adjust_player_item(p_player_id, p_item_name, p_quantity);
    ELSE
        PERFORM adjust_ship_item(p_to_ship, p_item_name, p_quantity);
    END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1b. dispatch_ship
-- Claims a docked ship and creates its trade together. p_cargo is the total
-- cargo the backend checked the trade against. If it has changed since, the
-- trade is refused instead of sailing with the wrong cargo.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_ship(
    p_player_id        UUID,
    p_ship_id          UUID,
    p_target_city_id   UUID,
    p_transaction_type TEXT,
    p_actions          JSONB,
    p_scheduled_date   DATE,
    p_cargo            INTEGER
)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_used INTEGER;
    v_id   UUID;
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

    INSERT INTO transactions (player_id, ship_id, transaction_type, actions, target_city_id, scheduled_date, status)
    VALUES (p_player_id, p_ship_id, p_transaction_type, p_actions, p_target_city_id, p_scheduled_date, 'PENDING')
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

-- ------------------------------------------------------------
-- 1c. complete_onboarding
-- Gives a new player their gold, ship and factory. Only works once.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_player_id UUID,
    p_gold      NUMERIC,
    p_ship      JSONB,   -- { name, speed, cargo_capacity }
    p_factory   JSONB    -- { factory_type, input_requirements, output_production }
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_home    UUID;
    v_ship    ships%ROWTYPE;
    v_factory factories%ROWTYPE;
BEGIN
    UPDATE players SET onboarding_complete = true, gold = p_gold
     WHERE id = p_player_id AND NOT onboarding_complete
    RETURNING home_port_id INTO v_home;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding already completed' USING ERRCODE = 'GM400';
    END IF;

    INSERT INTO ships (player_id, name, speed, cargo_capacity, status, current_city_id)
    VALUES (p_player_id, p_ship ->> 'name', (p_ship ->> 'speed')::INTEGER,
            (p_ship ->> 'cargo_capacity')::INTEGER, 'READY', v_home)
    RETURNING * INTO v_ship;

    INSERT INTO factories (player_id, factory_type, input_requirements, output_production, active)
    VALUES (p_player_id, p_factory ->> 'factory_type', p_factory -> 'input_requirements',
            p_factory -> 'output_production', true)
    RETURNING * INTO v_factory;

    RETURN jsonb_build_object('ship', to_jsonb(v_ship), 'factory', to_jsonb(v_factory));
END;
$$;

-- Backend (service role) only.
REVOKE ALL ON FUNCTION public.transfer_item(UUID, TEXT, INTEGER, UUID, UUID)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_ship(UUID, UUID, UUID, TEXT, JSONB, DATE, INTEGER)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_onboarding(UUID, NUMERIC, JSONB, JSONB)                  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_item(UUID, TEXT, INTEGER, UUID, UUID)                 TO service_role;
GRANT EXECUTE ON FUNCTION public.dispatch_ship(UUID, UUID, UUID, TEXT, JSONB, DATE, INTEGER)    TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(UUID, NUMERIC, JSONB, JSONB)               TO service_role;

-- ------------------------------------------------------------
-- 2. What actually happened in a trade
-- results is a list in the same order as actions.action:
--   { type, itemName, requested, filled, price, total }
-- For a trip home it lists what was unloaded: { type: 'unload', itemName, filled }
-- Both stay NULL for trades settled before this migration.
-- ------------------------------------------------------------
ALTER TABLE transactions ADD COLUMN results JSONB;
ALTER TABLE transactions ADD COLUMN failure_reason TEXT;

-- ------------------------------------------------------------
-- 3. One format for factory inputs
-- Older rows hold { "Grain": 2 }, { "item": "Grain", "quantity": 2 }, or
-- either of those (or the output) saved as a JSON string.
-- ------------------------------------------------------------
UPDATE factories SET input_requirements = (input_requirements #>> '{}')::jsonb
 WHERE jsonb_typeof(input_requirements) = 'string' AND (input_requirements #>> '{}') IS JSON;
UPDATE factories SET output_production = (output_production #>> '{}')::jsonb
 WHERE jsonb_typeof(output_production) = 'string' AND (output_production #>> '{}') IS JSON;

UPDATE factories SET input_requirements =
    CASE
        WHEN jsonb_typeof(input_requirements) <> 'object' THEN '[]'::jsonb
        WHEN input_requirements ? 'item' AND input_requirements ? 'quantity' THEN jsonb_build_array(input_requirements)
        ELSE (SELECT COALESCE(jsonb_agg(jsonb_build_object('item', e.key, 'quantity', e.value)), '[]'::jsonb)
                FROM jsonb_each(input_requirements) AS e)
    END
 WHERE jsonb_typeof(input_requirements) <> 'array';

ALTER TABLE factories ALTER COLUMN input_requirements SET DEFAULT '[]'::jsonb;
ALTER TABLE factories ADD CONSTRAINT factories_inputs_are_a_list
    CHECK (jsonb_typeof(input_requirements) = 'array');

-- ------------------------------------------------------------
-- 4. How many buys and sells one trade can hold
-- ------------------------------------------------------------
INSERT INTO configurations (key, value) VALUES ('max_trade_actions', '10'::jsonb)
ON CONFLICT (key) DO NOTHING;
