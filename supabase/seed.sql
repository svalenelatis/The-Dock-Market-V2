-- Initial game data. This file is the source for the starting cities, items and tags.

-- Insert items with proper PostgreSQL array syntax for tags
INSERT INTO items (name, base_price, components, tags) VALUES
('Grain', 10, ARRAY[]::TEXT[], ARRAY['Food']),
('Water', 10, ARRAY[]::TEXT[], ARRAY['Food']),
('Textiles', 10, ARRAY[]::TEXT[], ARRAY['Raw Materials']),
('Iron Ore', 10, ARRAY[]::TEXT[], ARRAY['Raw Materials']),
('Stone', 10, ARRAY[]::TEXT[], ARRAY['Raw Materials']),
('Wood', 10, ARRAY[]::TEXT[], ARRAY['Raw Materials']),
('Spices', 20, ARRAY[]::TEXT[], ARRAY['Luxury Goods']),
('Fruit', 20, ARRAY[]::TEXT[], ARRAY['Luxury Goods']),
('Gemstones', 20, ARRAY[]::TEXT[], ARRAY['Luxury Goods']),
('Livestock', 20, ARRAY[]::TEXT[], ARRAY['Food']),
('Flour', 15, ARRAY['Grain'], ARRAY['Refined Goods']),
('Iron', 30, ARRAY['Iron Ore', 'Wood'], ARRAY['Refined Goods']),
('Clothing', 40, ARRAY['Textiles', 'Livestock'], ARRAY['Manufactured Goods']),
('Rations', 70, ARRAY['Flour', 'Livestock', 'Water'], ARRAY['Food']),
('Armor and Weapons', 80, ARRAY['Iron', 'Wood', 'Coal'], ARRAY['Manufactured Goods']),
('Tools', 80, ARRAY['Iron', 'Wood', 'Coal'], ARRAY['Manufactured Goods']),
('Building Materials', 80, ARRAY['Stone', 'Wood', 'Iron'], ARRAY['Manufactured Goods']),
('Zerikanium', 270, ARRAY['Tools', 'Rations', 'Gemstones'], ARRAY['Luxury Goods']);

-- Insert city tags (tag definitions — effects describe what the tag does)
-- effects change how much a city makes (supply) or uses (demand), where 1 is normal.
-- "goods" are single items and "tags" are whole categories. City traits are permanent,
-- so theirs are small. Events are short and stock takes days to react, so theirs are large.
-- can_be_permanent: eligible as a base-layer city trait
-- can_be_event: eligible for random assignment by the daily handler
INSERT INTO city_tags (name, description, effects, can_be_permanent, can_be_event) VALUES
('Agricultural', 'This island grows a lot of food.', '{"supply": {"goods": {}, "tags": {"Food": 0.1}}, "demand": {"goods": {"Tools": 0.1}, "tags": {}}}', true, false),
('Industrial', 'This island produces a lot of goods.', '{"supply": {"goods": {}, "tags": {"Manufactured Goods": 0.1}}, "demand": {"goods": {"Rations": 0.1}, "tags": {"Raw Materials": 0.1}}}', true, false),
('Mining', 'This island has a lot of mines.', '{"supply": {"goods": {"Iron Ore": 0.1, "Stone": 0.1, "Gemstones": 0.1, "Zerikanium": 0.1}, "tags": {}}, "demand": {"goods": {"Wood": 0.1, "Tools": 0.1}, "tags": {}}}', true, false),
('Mercantile', 'This island is a hub of trade.', '{"supply": {"goods": {}, "tags": {"Food": 0.1, "Raw Materials": 0.1}}, "demand": {"goods": {"Zerikanium": 0.1}, "tags": {"Luxury Goods": 0.1, "Refined Goods": 0.1}}}', true, false),
('Military', 'This island has a strong military presence.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.1, "Building Materials": 0.1, "Rations": 0.2, "Clothing": 0.1}, "tags": {}}}', true, false),
('Isolated', 'This island is far from other islands.', '{"supply": {"goods": {}, "tags": {"Food": -0.1, "Raw Materials": -0.1, "Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}, "demand": {"goods": {}, "tags": {}}}', true, false),
('Cultural', 'This island has a rich cultural history.', '{"supply": {"goods": {"Clothing": 0.1, "Textiles": 0.1}, "tags": {"Luxury Goods": 0.1}}, "demand": {"goods": {}, "tags": {}}}', true, false),
('Xenophobic', 'This island dislikes other islands.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.2, "Zerikanium": 0.2}, "tags": {"Food": -0.1, "Raw Materials": -0.1, "Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}}', true, false),
('Wealthy', 'This island is very wealthy.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Gemstones": 0.2, "Zerikanium": 0.2, "Armor and Weapons": 0.1, "Building Materials": 0.1}, "tags": {"Food": -0.1, "Raw Materials": -0.1}}}', true, false),
('Poor', 'This island is very poor.', '{"supply": {"goods": {}, "tags": {"Food": -0.1, "Raw Materials": -0.1}}, "demand": {"goods": {"Zerikanium": -0.1}, "tags": {"Luxury Goods": -0.1, "Refined Goods": -0.1, "Manufactured Goods": -0.1}}}', true, false),
('Artisinal', 'This island produces high quality goods.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Textiles": 0.1, "Tools": 0.1, "Building Materials": 0.1}, "tags": {"Luxury Goods": 0.1}}}', true, false),
('Lawless', 'This island is full of pirates and outlaws.', '{"supply": {"goods": {"Water": -0.1}, "tags": {"Manufactured Goods": -0.1}}, "demand": {"goods": {"Armor and Weapons": 0.1, "Zerikanium": 0.1}, "tags": {}}}', true, false),
('Verdant', 'This island is lush and fertile.', '{"supply": {"goods": {"Wood": 0.1, "Livestock": 0.1}, "tags": {}}, "demand": {"goods": {"Tools": 0.1}, "tags": {}}}', true, false),
('Blighted', 'This island''s crops are suffering from a blight.', '{"supply": {"goods": {}, "tags": {"Food": -0.25}}, "demand": {"goods": {}, "tags": {}}}', true, false),
('Guarded Mines', 'This island has the only known Zerikanium mines, and guards them closely.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Zerikanium": 0.2}, "tags": {}}}', true, false);

-- Insert cities (triggers will auto-generate price_sheets rows)
-- Bigger cities hold more of everything, so trades move their prices less.
INSERT INTO cities (name, size, volatility, location) VALUES
('Katu', 2, 0.2, '{"x": 1, "y": 0}'),
('Blue Harbor', 1.5, 0.2, '{"x": 0, "y": 0}'),
('The Frem', 1, 0.1, '{"x": -1.75, "y": 2}'),
('Capricorn', 1.5, 0.1, '{"x": 1.5, "y": 1.25}'),
('Fae''lu', 0.75, 0.2, '{"x": 1, "y": 2}'),
('Greenlands', 1.5, 0.1, '{"x": 0.8, "y": -3.5}'),
('Southern Islands', 1, 0.2, '{"x": 2.5, "y": -2.5}'),
('Metal Isles', 1, 0.2, '{"x": -3, "y": 0}'),
('Magma Noir', 0.25, 0.1, '{"x": -1.1, "y": -2.2}'),
('Blazefin Isles', 1.5, 0.1, '{"x": -4, "y": -4}'),
('Northern Islands', 0.5, 0.1, '{"x": 1, "y": 4}'),
('Temikor', 1, 0.1, '{"x": -1, "y": 3}'),
('Eastern Tribes', 0.75, 0.2, '{"x": 3, "y": 1}'),
('Domain of the Merae', 1, 0.2, '{"x": -4, "y": 3}');

-- Every city buys Zerikanium, but only this one sells it.
UPDATE items SET only_sold_in = (SELECT id FROM cities WHERE name = 'Blazefin Isles') WHERE name = 'Zerikanium';

-- Insert random event tags (these are tag definitions that can be temporarily assigned)
INSERT INTO city_tags (name, description, effects, can_be_permanent, can_be_event) VALUES
('Drought', 'A drought has hit the island, causing food prices to rise.', '{"supply": {"goods": {"Water": -0.3}, "tags": {"Food": -0.5}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Bountiful Harvest', 'A bountiful harvest has caused food prices to drop.', '{"supply": {"goods": {}, "tags": {"Food": 0.5}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Exotic Caravan', 'A large merchant caravan has arrived, increasing the supply of exotic goods.', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Market Fire', 'A fire in the central market has destroyed some goods, reducing supply.', '{"supply": {"goods": {}, "tags": {"Raw Materials": -0.4, "Food": -0.3}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('High Tides', 'Exceptionally high tides have made fishing more difficult, reducing seafood supply.', '{"supply": {"goods": {"Rations": -0.3}, "tags": {"Food": -0.2}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Counterfeit Currency', 'A counterfeit currency scandal has made merchants wary, increasing the price of valuable goods.', '{"supply": {"goods": {}, "tags": {"Luxury Goods": -0.3}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Architect''s Commission', 'A wealthy noble has ordered new buildings, raising demand for construction materials.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Building Materials": 0.6}, "tags": {"Raw Materials": 0.3}}}', false, true),
('Guild Regulation', 'A trade guild has imposed new regulations, slightly raising the price of refined goods.', '{"supply": {"goods": {}, "tags": {"Refined Goods": -0.3}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Surplus Harvest', 'An unusually good harvest has caused a surplus of grains and produce.', '{"supply": {"goods": {"Grain": 0.4}, "tags": {"Food": 0.2}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Drunken Festival', 'A local festival has driven up alcohol consumption and demand for entertainment goods.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {}, "tags": {"Luxury Goods": 0.4}}}', false, true),
('Storm at Sea', 'A major storm has delayed merchant ships, reducing supply of imported goods.', '{"supply": {"goods": {}, "tags": {"Raw Materials": -0.4}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Plague Outbreak', 'A minor plague outbreak has increased demand for medicinal supplies.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Spices": 0.6, "Fruit": 0.4, "Water": 0.4}, "tags": {}}}', false, true),
('Flooded Farmlands', 'Heavy rains have flooded farmlands, causing crop shortages.', '{"supply": {"goods": {}, "tags": {"Food": -0.4}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Material Stockpile', 'A large stockpile of materials is being sold off, decreasing demand.', '{"supply": {"goods": {}, "tags": {"Raw Materials": 0.5}}, "demand": {"goods": {}, "tags": {"Manufactured Goods": 0.2}}}', false, true),
('Merchant Tax', 'New government taxes on merchants have slightly increased trade costs.', '{"supply": {"goods": {}, "tags": {"Food": -0.2, "Raw Materials": -0.2, "Luxury Goods": -0.2, "Refined Goods": -0.2, "Manufactured Goods": -0.2}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Black Market Surge', 'Illegal trade has undercut official markets, reducing prices of certain goods.', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {"Armor and Weapons": 0.4}, "tags": {}}}', false, true),
('Mystic''s Prophecy', 'A traveling mystic''s prediction has caused panic buying of certain valuables.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Gemstones": 0.7, "Spices": 0.4, "Textiles": 0.4}, "tags": {}}}', false, true),
('New Trade Agreement', 'A treaty has opened up new trade routes, slightly increasing the supply of imports.', '{"supply": {"goods": {}, "tags": {"Food": 0.3, "Raw Materials": 0.3}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Cattle Disease', 'A livestock disease has reduced the supply of meat and leather.', '{"supply": {"goods": {"Livestock": -0.6}, "tags": {}}, "demand": {"goods": {"Grain": 0.3}, "tags": {}}}', false, true),
('Mine Collapse', 'A tragic warehouse collapse has decreased ore production, raising metal prices.', '{"supply": {"goods": {"Iron Ore": -0.7, "Stone": -0.5, "Gemstones": -0.3}, "tags": {}}, "demand": {"goods": {"Tools": 0.4}, "tags": {}}}', false, true),
('Alchemy Breakthrough', 'Alchemists have discovered a new refining method, slightly increasing production of rare goods.', '{"supply": {"goods": {"Spices": 0.5, "Gemstones": 0.4}, "tags": {}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Theater Craze', 'A popular play has driven up demand for fine clothing and entertainment goods.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Clothing": 0.5}, "tags": {"Luxury Goods": 0.3}}}', false, true),
('Bandits', 'Bandits have been spotted in the area, driving up the demand for weapons.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Armor and Weapons": 0.7}, "tags": {}}}', false, true),
('Shipwreck', 'A ship sank in the nearby ocean, and the locals are diving to collect the valuables.', '{"supply": {"goods": {}, "tags": {"Luxury Goods": 0.5}}, "demand": {"goods": {"Tools": 0.4}, "tags": {}}}', false, true),
('Embezzlement Bust', 'An important member of the local government was caught embezzling funds, and now they find themself with a surplus to invest.', '{"supply": {"goods": {"Iron": 0.6, "Tools": 0.5, "Livestock": 0.4}, "tags": {}}, "demand": {"goods": {"Zerikanium": 0.6}, "tags": {}}}', false, true),
('Rescued Siren', 'A Siren that was previously being abused for tears has been rescued, massively lowering the supply of Siren Tears.', '{"supply": {"goods": {"Gemstones": -0.8}, "tags": {}}, "demand": {"goods": {}, "tags": {}}}', false, true),
('Refugee Influx', 'An influx of refugees has brought many more hands that are ready to work and mouths that need to be fed.', '{"supply": {"goods": {}, "tags": {"Manufactured Goods": 0.4}}, "demand": {"goods": {"Tools": 0.5}, "tags": {"Food": 0.7}}}', false, true),
('Storm-Wrecked', 'This island was recently hit by a storm, and is rebuilding.', '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Tools": 0.3}, "tags": {"Raw Materials": 0.3, "Manufactured Goods": 0.3}}}', false, true);

-- ============================================================
-- ENSURE price_sheets TABLE IS FULLY POPULATED
-- This runs after all inserts above. The triggers handle initial creation,
-- but this cross-join catch-all ensures no gaps if the seed is re-run
-- or if any rows were missed.
-- ============================================================

INSERT INTO price_sheets (city_id, item_id, price)
SELECT c.id, i.id, i.base_price
FROM cities c
CROSS JOIN items i
WHERE i.active = true
ON CONFLICT (city_id, item_id) DO NOTHING;

-- ============================================================
-- SEED CITY TAG ASSIGNMENTS (permanent tags for each city)
-- Links cities to their tag definitions via the junction table.
-- ============================================================

INSERT INTO city_tag_assignments (city_id, tag_id, is_permanent, active)
SELECT c.id, ct.id, true, true
FROM cities c, city_tags ct
WHERE
    (c.name = 'Katu' AND ct.name IN ('Industrial', 'Cultural', 'Mercantile'))
    OR (c.name = 'Blue Harbor' AND ct.name IN ('Mercantile', 'Lawless', 'Wealthy'))
    OR (c.name = 'The Frem' AND ct.name IN ('Verdant', 'Agricultural', 'Cultural'))
    OR (c.name = 'Capricorn' AND ct.name IN ('Mercantile', 'Wealthy', 'Artisinal', 'Cultural'))
    OR (c.name = 'Fae''lu' AND ct.name IN ('Xenophobic', 'Isolated', 'Wealthy'))
    OR (c.name = 'Greenlands' AND ct.name IN ('Verdant', 'Agricultural', 'Poor'))
    OR (c.name = 'Southern Islands' AND ct.name IN ('Isolated', 'Mining', 'Poor'))
    OR (c.name = 'Metal Isles' AND ct.name IN ('Lawless', 'Isolated', 'Wealthy'))
    OR (c.name = 'Magma Noir' AND ct.name IN ('Mining', 'Xenophobic', 'Isolated'))
    OR (c.name = 'Blazefin Isles' AND ct.name IN ('Xenophobic', 'Cultural', 'Poor', 'Military', 'Guarded Mines'))
    OR (c.name = 'Northern Islands' AND ct.name IN ('Isolated', 'Blighted', 'Poor'))
    OR (c.name = 'Temikor' AND ct.name IN ('Mining', 'Artisinal', 'Cultural'))
    OR (c.name = 'Eastern Tribes' AND ct.name IN ('Industrial', 'Isolated', 'Poor'))
    OR (c.name = 'Domain of the Merae' AND ct.name IN ('Agricultural', 'Artisinal', 'Xenophobic'))
ON CONFLICT (city_id, tag_id) DO NOTHING;
