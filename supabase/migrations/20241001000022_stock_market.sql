-- ============================================================
-- MIGRATION: Prices that follow supply, demand and stock
--
-- 1. Cities have a size, and a stock of every item
-- 2. Tags change supply and demand, instead of only demand
-- 3. Settings, and the price of Zerikanium
-- 4. reset_game resets stock
-- 5. Players can't read city sizes or tag effects
--
-- Pause the clock before applying this, and deploy the backend and frontend that
-- need it right after. The old ones can't run a day or show cities afterwards.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Stock
-- stock_level is relative to what the city normally holds: 1 is normal. The rules
-- are in backend/game/pricing.js.
-- ------------------------------------------------------------
ALTER TABLE cities ADD COLUMN size NUMERIC NOT NULL DEFAULT 1 CHECK (size BETWEEN 0.1 AND 100);
UPDATE cities c SET size = v.size
  FROM (VALUES ('Katu', 2), ('Blue Harbor', 1.5), ('Capricorn', 1.5), ('Greenlands', 1.5), ('Fae''lu', 0.75), ('Magma Noir', 0.25), ('Eastern Tribes', 0.75), ('Blazefin Isles', 1.5), ('Northern Islands', 0.5)) AS v(name, size)
 WHERE c.name = v.name;

ALTER TABLE price_sheets ADD COLUMN stock_level NUMERIC NOT NULL DEFAULT 1 CHECK (stock_level > 0);
-- Start from the stock that gives today's prices, so nothing jumps.
UPDATE price_sheets p SET stock_level = GREATEST(round(power(i.base_price / p.price, 1 / 0.9), 8), 0.01)
  FROM items i WHERE i.id = p.item_id AND i.base_price > 0 AND p.price > 0;
ALTER TABLE price_sheets DROP COLUMN demand_setpoint, DROP COLUMN integral;

-- ------------------------------------------------------------
-- 2. Tag effects: { supply: { goods, tags }, demand: { goods, tags } }
-- What other tags did to demand stays the same.
-- ------------------------------------------------------------
ALTER TABLE city_tags ALTER COLUMN effects SET DEFAULT '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {}, "tags": {}}}';
UPDATE city_tags SET effects = jsonb_build_object(
    'supply', '{"goods": {}, "tags": {}}'::jsonb,
    'demand', '{"goods": {}, "tags": {}}'::jsonb || effects)
 WHERE true;

-- The tags the game comes with get new effects, the same as in seed.sql.
UPDATE city_tags t SET effects = v.effects::jsonb
  FROM (VALUES
    ('Agricultural', '{"supply": {"goods": {}, "tags": {"Food": 0.1}}, "demand": {"goods": {"Tools": 0.1}, "tags": {}}}'),
    ('Industrial', '{"supply": {"goods": {}, "tags": {"Manufactured Goods": 0.1}}, "demand": {"goods": {"Rations": 0.1}, "tags": {"Raw Materials": 0.1}}}'),
    ('Mining', '{"supply": {"goods": {"Iron Ore": 0.1, "Stone": 0.1, "Gemstones": 0.1, "Zerikanium": 0.1}, "tags": {}}, "demand": {"goods": {"Wood": 0.1, "Tools": 0.1}, "tags": {}}}'),
    ('Mercantile', '{"supply": {"goods": {}, "tags": {"Food": 0.1, "Raw Materials": 0.1}}, "demand": {"goods": {"Zerikanium": 0.1}, "tags": {"Luxury Goods": 0.1, "Refined Goods": 0.1}}}'),
    ('Military', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.1, "Building Materials": 0.1, "Rations": 0.2, "Clothing": 0.1}, "tags": {}}}'),
    ('Isolated', '{"supply": {"goods": {}, "tags": {"Food": -0.1, "Raw Materials": -0.1, "Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Cultural', '{"supply": {"goods": {"Clothing": 0.1, "Textiles": 0.1}, "tags": {"Luxury Goods": 0.1}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Xenophobic', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.2, "Zerikanium": 0.2}, "tags": {"Food": -0.1, "Raw Materials": -0.1, "Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}}'),
    ('Wealthy', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Gemstones": 0.2, "Zerikanium": 0.2, "Armor and Weapons": 0.1, "Building Materials": 0.1}, "tags": {"Food": -0.1, "Raw Materials": -0.1}}}'),
    ('Poor', '{"supply": {"goods": {}, "tags": {"Food": -0.1, "Raw Materials": -0.1}}, "demand": {"goods": {"Zerikanium": -0.1}, "tags": {"Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}}'),
    ('Artisinal', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Textiles": 0.1, "Tools": 0.1, "Building Materials": 0.1}, "tags": {"Luxury Goods": 0.1}}}'),
    ('Lawless', '{"supply": {"goods": {"Water": -0.1}, "tags": {"Manufactured Goods": -0.1}}, "demand": {"goods": {"Armor and Weapons": 0.1, "Zerikanium": 0.1}, "tags": {}}}'),
    ('Verdant', '{"supply": {"goods": {"Wood": 0.1, "Livestock": 0.1}, "tags": {}}, "demand": {"goods": {"Tools": 0.1}, "tags": {}}}'),
    ('Blighted', '{"supply": {"goods": {}, "tags": {"Food": -0.25}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Drought', '{"supply": {"goods": {"Water": -0.3}, "tags": {"Food": -0.5}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Bountiful Harvest', '{"supply": {"goods": {}, "tags": {"Food": 0.5}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Exotic Caravan', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Market Fire', '{"supply": {"goods": {}, "tags": {"Raw Materials": -0.4, "Food": -0.3}}, "demand": {"goods": {}, "tags": {}}}'),
    ('High Tides', '{"supply": {"goods": {"Rations": -0.3}, "tags": {"Food": -0.2}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Counterfeit Currency', '{"supply": {"goods": {}, "tags": {"Luxury Goods": -0.3}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Architect''s Commission', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Building Materials": 0.6}, "tags": {"Raw Materials": 0.3}}}'),
    ('Guild Regulation', '{"supply": {"goods": {}, "tags": {"Refined Goods": -0.3}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Surplus Harvest', '{"supply": {"goods": {"Grain": 0.4}, "tags": {"Food": 0.2}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Drunken Festival', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {}, "tags": {"Luxury Goods": 0.4}}}'),
    ('Storm at Sea', '{"supply": {"goods": {}, "tags": {"Raw Materials": -0.4}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Plague Outbreak', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Spices": 0.6, "Fruit": 0.4, "Water": 0.4}, "tags": {}}}'),
    ('Flooded Farmlands', '{"supply": {"goods": {}, "tags": {"Food": -0.4}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Material Stockpile', '{"supply": {"goods": {}, "tags": {"Raw Materials": 0.5}}, "demand": {"goods": {}, "tags": {"Manufactured Goods": 0.2}}}'),
    ('Merchant Tax', '{"supply": {"goods": {}, "tags": {"Food": -0.2, "Raw Materials": -0.2, "Luxury Goods": -0.2, "Refined Goods": -0.2, "Manufactured Goods": -0.2}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Black Market Surge', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {"Armor and Weapons": 0.4}, "tags": {}}}'),
    ('Mystic''s Prophecy', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Gemstones": 0.7, "Spices": 0.4, "Textiles": 0.4}, "tags": {}}}'),
    ('New Trade Agreement', '{"supply": {"goods": {}, "tags": {"Food": 0.3, "Raw Materials": 0.3}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Cattle Disease', '{"supply": {"goods": {"Livestock": -0.6}, "tags": {}}, "demand": {"goods": {"Grain": 0.3}, "tags": {}}}'),
    ('Mine Collapse', '{"supply": {"goods": {"Iron Ore": -0.7, "Stone": -0.5, "Gemstones": -0.3}, "tags": {}}, "demand": {"goods": {"Tools": 0.4}, "tags": {}}}'),
    ('Alchemy Breakthrough', '{"supply": {"goods": {"Spices": 0.5, "Gemstones": 0.4}, "tags": {}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Theater Craze', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Clothing": 0.5}, "tags": {"Luxury Goods": 0.3}}}'),
    ('Bandits', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.7}, "tags": {}}}'),
    ('Shipwreck', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {"Tools": 0.4}, "tags": {}}}'),
    ('Embezzlement Bust', '{"supply": {"goods": {"Iron": 0.6, "Tools": 0.5, "Livestock": 0.4}, "tags": {}}, "demand": {"goods": {"Zerikanium": 0.6}, "tags": {}}}'),
    ('Rescued Siren', '{"supply": {"goods": {"Gemstones": -0.8}, "tags": {}}, "demand": {"goods": {}, "tags": {}}}'),
    ('Refugee Influx', '{"supply": {"goods": {}, "tags": {"Manufactured Goods": 0.4}}, "demand": {"goods": {"Tools": 0.5}, "tags": {"Food": 0.7}}}')
  ) AS v(name, effects)
 WHERE t.name = v.name AND NOT t.is_admin_override;

-- ------------------------------------------------------------
-- 3. Settings and Zerikanium
-- ------------------------------------------------------------
INSERT INTO configurations (key, value) VALUES ('normal_stock', '600') ON CONFLICT (key) DO NOTHING;
-- Events are stronger now. A chance that an admin chose is kept.
UPDATE configurations SET value = '0.2' WHERE key = 'random_tag_chance' AND value = '0.25';

UPDATE price_sheets p SET price = GREATEST(round(p.price * 100 / i.base_price, 2), 0.01)
  FROM items i WHERE i.id = p.item_id AND i.name = 'Zerikanium' AND i.base_price > 100;
UPDATE items SET base_price = 100 WHERE name = 'Zerikanium' AND base_price > 100;

-- ------------------------------------------------------------
-- 4. reset_game
-- Only the line for price_sheets is different from migration 021. The backend then
-- moves prices to where each city's tags make them settle.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_game()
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
    UPDATE price_sheets p SET price = i.base_price, stock_level = 1
      FROM items i WHERE i.id = p.item_id;

    RETURN QUERY
    UPDATE game_clock SET current_day = 1, next_day_at = NULL, seconds_left = day_length_minutes * 60
     WHERE id RETURNING *;
END;
$$;

-- ------------------------------------------------------------
-- 5. What players can't read
-- Sizes show how much stock there is, and effects show where prices are going.
-- Reading every column of these tables from the browser now fails: name the columns.
-- ------------------------------------------------------------
REVOKE SELECT ON cities, city_tags FROM anon, authenticated;
GRANT SELECT (id, name, volatility, location, active, updated_at) ON cities TO anon, authenticated;
GRANT SELECT (id, name, description, active, can_be_permanent, can_be_event, is_admin_override) ON city_tags TO anon, authenticated;
