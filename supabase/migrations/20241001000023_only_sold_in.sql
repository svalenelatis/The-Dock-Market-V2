-- ============================================================
-- MIGRATION: Items that only one city sells
--
-- Apply this before deploying the backend and frontend that need it.
-- ============================================================

-- Every city buys and prices the item, but players can only buy it in this one.
-- NULL means every city sells it.
ALTER TABLE items ADD COLUMN only_sold_in UUID REFERENCES cities(id);

-- ------------------------------------------------------------
-- Zerikanium is expensive, and only sold far away. The same as in seed.sql, which
-- fills a new database after this. A game without Blazefin Isles is left as it is.
-- ------------------------------------------------------------
UPDATE items i SET only_sold_in = c.id
  FROM cities c WHERE i.name = 'Zerikanium' AND c.name = 'Blazefin Isles';

-- Prices keep their distance from the base price. A base price that an admin chose is kept.
UPDATE price_sheets p SET price = round(p.price * 2.7, 2)
  FROM items i WHERE i.id = p.item_id AND i.name = 'Zerikanium' AND i.base_price = 100 AND i.only_sold_in IS NOT NULL;
UPDATE items SET base_price = 270 WHERE name = 'Zerikanium' AND base_price = 100 AND only_sold_in IS NOT NULL;

INSERT INTO city_tags (name, description, effects, can_be_permanent, can_be_event)
SELECT 'Guarded Mines', 'This island has the only known Zerikanium mines, and guards them closely.',
       '{"supply": {"goods": {}, "tags": {}}, "demand": {"goods": {"Zerikanium": 0.2}, "tags": {}}}', true, false
  FROM items WHERE name = 'Zerikanium' AND only_sold_in IS NOT NULL
ON CONFLICT (name) DO NOTHING;

INSERT INTO city_tag_assignments (city_id, tag_id, is_permanent, active)
SELECT i.only_sold_in, t.id, true, true
  FROM items i, city_tags t WHERE i.name = 'Zerikanium' AND i.only_sold_in IS NOT NULL AND t.name = 'Guarded Mines'
ON CONFLICT (city_id, tag_id) DO NOTHING;
