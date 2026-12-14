-- ============================================================
-- MIGRATION: The Exchange
--
-- Each player gets their own shop of ships and buildings, restocked for everyone
-- every few days by a new day step, `exchange`. Players can read their own offers;
-- buying, rerolling and restocking go through the backend, each as one function.
-- The backend rolls the offers and passes them in, because what can be rolled is
-- the `exchange` setting, which the backend validates.
--
-- Also replaces Coal in item components with Wood, because there is no Coal.
--
-- Apply this before deploying the backend and frontend that need it.
-- ============================================================

-- ------------------------------------------------------------
-- 1. No Coal yet: Wood lights the fires instead
-- ------------------------------------------------------------
UPDATE items
   SET components = CASE WHEN 'Wood' = ANY(components) THEN array_remove(components, 'Coal')
                         ELSE array_replace(components, 'Coal', 'Wood') END
 WHERE 'Coal' = ANY(components);

-- ------------------------------------------------------------
-- 2. Offers
-- stocked_day: the day this stock was put out. A player only ever has one
-- stock; restocking deletes the old one.
-- slot: its place in the shop. Slot 0 is always a ship and slot 1 a building.
-- spec: { speed, cargo_capacity } for a ship,
--       { input_requirements, output_production } for a building.
-- price: fixed when the offer is rolled.
-- rerolled: it replaced an unsold offer. A player may reroll once per stock.
-- ------------------------------------------------------------
CREATE TABLE exchange_offers (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id   UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    stocked_day INTEGER NOT NULL,
    slot        INTEGER NOT NULL CHECK (slot >= 0),
    kind        TEXT NOT NULL CHECK (kind IN ('ship', 'factory')),
    name        TEXT NOT NULL,
    spec        JSONB NOT NULL,
    price       NUMERIC(12,2) NOT NULL CHECK (price >= 0),
    rerolled    BOOLEAN NOT NULL DEFAULT false,
    sold_on_day INTEGER,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (player_id, stocked_day, slot)
);
ALTER TABLE exchange_offers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can view own exchange offers" ON exchange_offers
    FOR SELECT USING (player_id = auth.uid());
REVOKE ALL ON exchange_offers FROM anon, authenticated;
GRANT SELECT ON exchange_offers TO authenticated;

-- ------------------------------------------------------------
-- 3. The exchange day step, after factories
-- ------------------------------------------------------------
ALTER TABLE game_day_steps DROP CONSTRAINT game_day_steps_step_check;
ALTER TABLE game_day_steps ADD CONSTRAINT game_day_steps_step_check
    CHECK (step IN ('market', 'trades', 'factories', 'exchange'));

-- Only the list of steps is different from migration 020.
CREATE OR REPLACE FUNCTION public.start_next_day(p_from_day INTEGER DEFAULT NULL)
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

    INSERT INTO game_day_steps (day, step)
    VALUES (v_day, 'market'), (v_day, 'trades'), (v_day, 'factories'), (v_day, 'exchange');
    RETURN v_day;
END;
$$;

-- ------------------------------------------------------------
-- 4. Exchange functions. Each locks the player first, then their offers, so
-- they can't deadlock with each other.
-- p_offers: [{ slot, kind, name, spec, price }]
-- ------------------------------------------------------------

-- Put out a player's stock for p_stocked_day, replacing any older stock.
-- Returns false, and changes nothing, if they already have it.
CREATE FUNCTION public.stock_exchange(p_player_id UUID, p_stocked_day INTEGER, p_offers JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    PERFORM 1 FROM players WHERE id = p_player_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Player not found' USING ERRCODE = 'GM404';
    END IF;
    IF EXISTS (SELECT 1 FROM exchange_offers WHERE player_id = p_player_id AND stocked_day = p_stocked_day) THEN
        RETURN false;
    END IF;

    DELETE FROM exchange_offers WHERE player_id = p_player_id;
    INSERT INTO exchange_offers (player_id, stocked_day, slot, kind, name, spec, price)
    SELECT p_player_id, p_stocked_day, (o ->> 'slot')::INTEGER, o ->> 'kind', o ->> 'name', o -> 'spec', (o ->> 'price')::NUMERIC
      FROM jsonb_array_elements(p_offers) AS o;
    RETURN true;
END;
$$;

-- Buy an offer from the current stock: take the gold and give the ship or building.
-- A ship is docked at home and needs a name. Returns { kind, price, gold, asset }.
CREATE FUNCTION public.buy_exchange_offer(
    p_player_id   UUID,
    p_offer_id    UUID,
    p_stocked_day INTEGER,  -- the current stock, so an old offer can't be bought
    p_day         INTEGER,
    p_ship_name   TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_player  players%ROWTYPE;
    v_offer   exchange_offers%ROWTYPE;
    v_ship    ships%ROWTYPE;
    v_factory factories%ROWTYPE;
    v_asset   JSONB;
BEGIN
    SELECT * INTO v_player FROM players WHERE id = p_player_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Player not found' USING ERRCODE = 'GM404';
    END IF;
    SELECT * INTO v_offer FROM exchange_offers WHERE id = p_offer_id AND player_id = p_player_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Offer not found' USING ERRCODE = 'GM404';
    END IF;
    IF v_offer.stocked_day <> p_stocked_day THEN
        RAISE EXCEPTION 'That offer has expired: the Exchange has restocked' USING ERRCODE = 'GM400';
    END IF;
    IF v_offer.sold_on_day IS NOT NULL THEN
        RAISE EXCEPTION 'You have already bought this' USING ERRCODE = 'GM400';
    END IF;
    IF v_player.gold < v_offer.price THEN
        RAISE EXCEPTION 'Not enough gold: it costs %', trim_scale(v_offer.price) USING ERRCODE = 'GM400';
    END IF;
    IF v_offer.kind = 'ship' AND COALESCE(btrim(p_ship_name), '') = '' THEN
        RAISE EXCEPTION 'Name your new ship' USING ERRCODE = 'GM400';
    END IF;

    UPDATE players SET gold = gold - v_offer.price WHERE id = p_player_id;

    IF v_offer.kind = 'ship' THEN
        INSERT INTO ships (player_id, name, speed, cargo_capacity, status, current_city_id)
        VALUES (p_player_id, btrim(p_ship_name), (v_offer.spec ->> 'speed')::INTEGER,
                (v_offer.spec ->> 'cargo_capacity')::INTEGER, 'READY', v_player.home_port_id)
        RETURNING * INTO v_ship;
        v_asset := to_jsonb(v_ship);
    ELSE
        INSERT INTO factories (player_id, factory_type, input_requirements, output_production, active)
        VALUES (p_player_id, v_offer.name, v_offer.spec -> 'input_requirements', v_offer.spec -> 'output_production', true)
        RETURNING * INTO v_factory;
        v_asset := to_jsonb(v_factory);
    END IF;

    UPDATE exchange_offers SET sold_on_day = p_day WHERE id = p_offer_id;
    RETURN jsonb_build_object('kind', v_offer.kind, 'price', v_offer.price,
                              'gold', v_player.gold - v_offer.price, 'asset', v_asset);
END;
$$;

-- Replace the unsold offers of the current stock with those in the same slots of
-- p_offers, for p_cost gold. Once per stock. Returns the whole stock afterwards.
CREATE FUNCTION public.reroll_exchange(p_player_id UUID, p_stocked_day INTEGER, p_cost NUMERIC, p_offers JSONB)
RETURNS SETOF exchange_offers
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_gold  NUMERIC;
    v_slots INTEGER[];
BEGIN
    SELECT gold INTO v_gold FROM players WHERE id = p_player_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Player not found' USING ERRCODE = 'GM404';
    END IF;
    PERFORM 1 FROM exchange_offers WHERE player_id = p_player_id AND stocked_day = p_stocked_day FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Your Exchange has no stock yet' USING ERRCODE = 'GM400';
    END IF;
    IF EXISTS (SELECT 1 FROM exchange_offers WHERE player_id = p_player_id AND stocked_day = p_stocked_day AND rerolled) THEN
        RAISE EXCEPTION 'You have already rerolled this stock' USING ERRCODE = 'GM400';
    END IF;
    SELECT array_agg(slot) INTO v_slots FROM exchange_offers
     WHERE player_id = p_player_id AND stocked_day = p_stocked_day AND sold_on_day IS NULL;
    IF v_slots IS NULL THEN
        RAISE EXCEPTION 'You have bought everything, so there is nothing to reroll' USING ERRCODE = 'GM400';
    END IF;
    IF v_gold < p_cost THEN
        RAISE EXCEPTION 'Not enough gold: a reroll costs %', trim_scale(p_cost) USING ERRCODE = 'GM400';
    END IF;

    UPDATE players SET gold = gold - p_cost WHERE id = p_player_id;
    DELETE FROM exchange_offers WHERE player_id = p_player_id AND stocked_day = p_stocked_day AND slot = ANY(v_slots);
    INSERT INTO exchange_offers (player_id, stocked_day, slot, kind, name, spec, price, rerolled)
    SELECT p_player_id, p_stocked_day, (o ->> 'slot')::INTEGER, o ->> 'kind', o ->> 'name', o -> 'spec', (o ->> 'price')::NUMERIC, true
      FROM jsonb_array_elements(p_offers) AS o
     WHERE (o ->> 'slot')::INTEGER = ANY(v_slots);

    RETURN QUERY SELECT * FROM exchange_offers
     WHERE player_id = p_player_id AND stocked_day = p_stocked_day ORDER BY slot;
END;
$$;

REVOKE ALL ON FUNCTION public.stock_exchange(UUID, INTEGER, JSONB)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buy_exchange_offer(UUID, UUID, INTEGER, INTEGER, TEXT)     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reroll_exchange(UUID, INTEGER, NUMERIC, JSONB)             FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_exchange(UUID, INTEGER, JSONB)                    TO service_role;
GRANT EXECUTE ON FUNCTION public.buy_exchange_offer(UUID, UUID, INTEGER, INTEGER, TEXT)  TO service_role;
GRANT EXECUTE ON FUNCTION public.reroll_exchange(UUID, INTEGER, NUMERIC, JSONB)          TO service_role;

-- ------------------------------------------------------------
-- 5. reset_game also clears every Exchange. Otherwise the same as migration 022.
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
    DELETE FROM exchange_offers WHERE true;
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
-- 6. The exchange setting. The same as EXCHANGE_DEFAULT in
-- backend/game/exchangeDefaults.js; database.test.js checks they match.
-- ------------------------------------------------------------
INSERT INTO configurations (key, value) VALUES ('exchange', '{
  "refresh_days": 6,
  "offers": 4,
  "reroll_cost": 75,
  "price_growth": 0.25,
  "ships": [
    {
      "name": "Sloop",
      "price": 600,
      "weight": 6,
      "speed": 1,
      "cargo_capacity": 20
    },
    {
      "name": "Cutter",
      "price": 750,
      "weight": 3,
      "speed": 2,
      "cargo_capacity": 15
    },
    {
      "name": "Merchantman",
      "price": 950,
      "weight": 2,
      "speed": 1,
      "cargo_capacity": 35
    },
    {
      "name": "Clipper",
      "price": 1400,
      "weight": 1,
      "speed": 3,
      "cargo_capacity": 25
    }
  ],
  "factories": [
    {
      "name": "Farm",
      "price": 400,
      "weight": 3,
      "input_requirements": [],
      "output_production": {
        "item": "Grain",
        "quantity": 3
      }
    },
    {
      "name": "Lumber Camp",
      "price": 400,
      "weight": 3,
      "input_requirements": [],
      "output_production": {
        "item": "Wood",
        "quantity": 3
      }
    },
    {
      "name": "Quarry",
      "price": 400,
      "weight": 2,
      "input_requirements": [],
      "output_production": {
        "item": "Stone",
        "quantity": 3
      }
    },
    {
      "name": "Iron Mine",
      "price": 400,
      "weight": 2,
      "input_requirements": [],
      "output_production": {
        "item": "Iron Ore",
        "quantity": 3
      }
    },
    {
      "name": "Ranch",
      "price": 450,
      "weight": 2,
      "input_requirements": [],
      "output_production": {
        "item": "Livestock",
        "quantity": 2
      }
    },
    {
      "name": "Orchard",
      "price": 450,
      "weight": 1,
      "input_requirements": [],
      "output_production": {
        "item": "Fruit",
        "quantity": 2
      }
    },
    {
      "name": "Gem Mine",
      "price": 500,
      "weight": 1,
      "input_requirements": [],
      "output_production": {
        "item": "Gemstones",
        "quantity": 2
      }
    },
    {
      "name": "Flour Mill",
      "price": 450,
      "weight": 4,
      "input_requirements": [
        {
          "item": "Grain",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Flour",
        "quantity": 5
      }
    },
    {
      "name": "Ironworks",
      "price": 500,
      "weight": 4,
      "input_requirements": [
        {
          "item": "Iron Ore",
          "quantity": 3
        },
        {
          "item": "Wood",
          "quantity": 2
        }
      ],
      "output_production": {
        "item": "Iron",
        "quantity": 3
      }
    },
    {
      "name": "Tailor",
      "price": 600,
      "weight": 3,
      "input_requirements": [
        {
          "item": "Textiles",
          "quantity": 2
        },
        {
          "item": "Livestock",
          "quantity": 1
        }
      ],
      "output_production": {
        "item": "Clothing",
        "quantity": 2
      }
    },
    {
      "name": "Galley Kitchen",
      "price": 900,
      "weight": 2,
      "input_requirements": [
        {
          "item": "Flour",
          "quantity": 2
        },
        {
          "item": "Livestock",
          "quantity": 1
        },
        {
          "item": "Water",
          "quantity": 2
        }
      ],
      "output_production": {
        "item": "Rations",
        "quantity": 2
      }
    },
    {
      "name": "Mason''s Yard",
      "price": 1000,
      "weight": 2,
      "input_requirements": [
        {
          "item": "Stone",
          "quantity": 2
        },
        {
          "item": "Wood",
          "quantity": 1
        },
        {
          "item": "Iron",
          "quantity": 1
        }
      ],
      "output_production": {
        "item": "Building Materials",
        "quantity": 2
      }
    },
    {
      "name": "Toolmaker",
      "price": 1200,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Iron",
          "quantity": 2
        },
        {
          "item": "Wood",
          "quantity": 2
        }
      ],
      "output_production": {
        "item": "Tools",
        "quantity": 2
      }
    },
    {
      "name": "Armory",
      "price": 1200,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Iron",
          "quantity": 2
        },
        {
          "item": "Wood",
          "quantity": 2
        }
      ],
      "output_production": {
        "item": "Armor and Weapons",
        "quantity": 2
      }
    },
    {
      "name": "Granary",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Grain",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Water Works",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Water",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Weaver''s Stall",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Textiles",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Assay Office",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Iron Ore",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Stoneworks",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Stone",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Lumber Yard",
      "price": 250,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Wood",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 40
      }
    },
    {
      "name": "Bakery",
      "price": 350,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Flour",
          "quantity": 4
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 60
      }
    },
    {
      "name": "Tavern",
      "price": 400,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Grain",
          "quantity": 3
        },
        {
          "item": "Water",
          "quantity": 3
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 66
      }
    },
    {
      "name": "Clothier",
      "price": 450,
      "weight": 1,
      "input_requirements": [
        {
          "item": "Clothing",
          "quantity": 2
        }
      ],
      "output_production": {
        "item": "Gold",
        "quantity": 80
      }
    },
    {
      "name": "Bank",
      "price": 1000,
      "weight": 1,
      "input_requirements": [],
      "output_production": {
        "item": "Gold",
        "quantity": 20
      }
    }
  ]
}'::jsonb)
ON CONFLICT (key) DO NOTHING;
