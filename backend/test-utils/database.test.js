import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { createTestDatabase } = require('./testDatabase')

// These run the real migrations, so they cover the database functions that the
// in-memory fake can't.

const P1 = '00000000-0000-0000-0000-0000000000a1'
const P2 = '00000000-0000-0000-0000-0000000000a2'
const HOME = '00000000-0000-0000-0000-0000000000c1'
const PORT = '00000000-0000-0000-0000-0000000000c2'
const SHIP = '00000000-0000-0000-0000-0000000000d1'
const SHIP2 = '00000000-0000-0000-0000-0000000000d2'
const OTHERS_SHIP = '00000000-0000-0000-0000-0000000000d3'

const SEED = `
  INSERT INTO items (name, base_price) VALUES ('Grain', 10), ('Wood', 10), ('Iron', 30);
  INSERT INTO cities (id, name, location) VALUES
    ('${HOME}', 'Katu', '{"x":0,"y":0}'), ('${PORT}', 'Blue Harbor', '{"x":1,"y":0}');
  INSERT INTO auth.users (id, email) VALUES ('${P1}', 'a@x.test'), ('${P2}', 'b@x.test');
  INSERT INTO players (id, email, username, gold, home_port_id, onboarding_complete) VALUES
    ('${P1}', 'a@x.test', 'a', 50, '${HOME}', true), ('${P2}', 'b@x.test', 'b', 50, '${HOME}', false);
  INSERT INTO ships (id, player_id, name, speed, cargo_capacity) VALUES
    ('${SHIP}', '${P1}', 'Gull', 1, 15), ('${SHIP2}', '${P1}', 'Tern', 1, 5), ('${OTHERS_SHIP}', '${P2}', 'Skua', 1, 15);
  INSERT INTO player_inventories (player_id, item_name, quantity) VALUES ('${P1}', 'Grain', 10);
`

let db
beforeAll(async () => {
  db = (await createTestDatabase()).db
  await db.exec(SEED)
}, 60000)

beforeEach(() => db.exec('BEGIN'))
afterEach(() => db.exec('ROLLBACK'))

const rows = async (sql, args) => (await db.query(sql, args)).rows
/** Run a call that should fail, keeping the surrounding transaction usable. */
async function failure(sql, args) {
  await db.exec('SAVEPOINT s')
  try {
    await db.query(sql, args)
  } catch (err) {
    await db.exec('ROLLBACK TO s')
    return { code: err.code, message: err.message }
  }
  throw new Error('Expected the call to fail')
}
const held = async () => (await rows(`SELECT quantity FROM player_inventories WHERE player_id = '${P1}' AND item_name = 'Grain'`))[0]?.quantity ?? 0
const aboard = async (ship) => (await rows(`SELECT quantity FROM ship_inventories WHERE ship_id = '${ship}' AND item_name = 'Grain'`))[0]?.quantity ?? 0

describe('transfer_item', () => {
  const CALL = 'SELECT transfer_item($1, $2, $3, $4, $5)'

  it('moves items aboard, between ships, and back', async () => {
    await db.query(CALL, [P1, 'Grain', 10, null, SHIP])
    expect([await held(), await aboard(SHIP)]).toEqual([0, 10])
    await db.query(CALL, [P1, 'Grain', 4, SHIP, SHIP2])
    expect([await aboard(SHIP), await aboard(SHIP2)]).toEqual([6, 4])
    await db.query(CALL, [P1, 'Grain', 6, SHIP, null])
    expect([await held(), await aboard(SHIP)]).toEqual([6, 0])
    expect(await rows('SELECT * FROM ship_inventories WHERE quantity = 0')).toEqual([])
  })

  it('does not duplicate items when the same transfer is sent twice', async () => {
    await db.query(CALL, [P1, 'Grain', 10, null, SHIP])
    expect(await failure(CALL, [P1, 'Grain', 10, null, SHIP])).toMatchObject({ code: 'GM400' })
    await db.query(CALL, [P1, 'Grain', 10, SHIP, null])
    expect(await failure(CALL, [P1, 'Grain', 10, SHIP, null])).toMatchObject({ code: 'GM400', message: 'Not enough Grain to move' })
    expect([await held(), await aboard(SHIP)]).toEqual([10, 0])
  })

  it('refuses a transfer that does not fit, and changes nothing', async () => {
    expect(await failure(CALL, [P1, 'Grain', 6, null, SHIP2])).toMatchObject({ code: 'GM400', message: 'Not enough cargo space: 0 of 5 used' })
    expect([await held(), await aboard(SHIP2)]).toEqual([10, 0])
  })

  it("refuses another player's ship, a ship at sea, a bad quantity, and the same place twice", async () => {
    expect(await failure(CALL, [P1, 'Grain', 1, null, OTHERS_SHIP])).toMatchObject({ code: 'GM404' })
    expect(await failure(CALL, [P1, 'Grain', -1, null, SHIP])).toMatchObject({ code: 'GM400' })
    expect(await failure(CALL, [P1, 'Grain', 1, SHIP, SHIP])).toMatchObject({ code: 'GM400' })
    expect(await failure(CALL, [P1, 'Grain', 1, null, null])).toMatchObject({ code: 'GM400' })
    await db.query(`UPDATE ships SET status = 'TRAVELING' WHERE id = $1`, [SHIP])
    expect(await failure(CALL, [P1, 'Grain', 1, null, SHIP])).toMatchObject({ code: 'GM400', message: 'Gull must be docked to move cargo' })
  })
})

describe('dispatch_ship', () => {
  const CALL = 'SELECT * FROM dispatch_ship($1, $2, $3, $4, $5, $6, $7)'
  const args = (over = {}) => {
    const a = { player: P1, ship: SHIP, cargo: 0, ...over }
    return [a.player, a.ship, PORT, 'BUY', { action: [{ type: 'buy', itemName: 'Grain', quantity: 1 }] }, 2, a.cargo]
  }
  const trades = async () => Number((await rows('SELECT count(*) AS n FROM transactions'))[0].n)

  it('sends a ship once, however often it is asked', async () => {
    await db.exec('UPDATE game_clock SET current_day = 5')
    expect(await rows(CALL, args())).toEqual([{ transaction_id: expect.any(String), arrival_day: 7 }])
    expect(await failure(CALL, args())).toMatchObject({ code: 'GM400', message: 'This ship is not docked' })
    expect(await trades()).toBe(1)
    expect((await rows('SELECT status FROM ships WHERE id = $1', [SHIP]))[0].status).toBe('TRAVELING')
  })

  it('leaves the ship docked when its cargo changed after the check', async () => {
    await db.query('SELECT transfer_item($1, $2, $3, $4, $5)', [P1, 'Grain', 3, null, SHIP])
    expect(await failure(CALL, args({ cargo: 0 }))).toMatchObject({ code: 'GM400' })
    expect(await trades()).toBe(0)
    expect((await rows('SELECT status FROM ships WHERE id = $1', [SHIP]))[0].status).toBe('READY')
  })

  it("refuses another player's ship", async () => {
    expect(await failure(CALL, args({ ship: OTHERS_SHIP }))).toMatchObject({ code: 'GM400' })
  })
})

describe('complete_onboarding', () => {
  const CALL = 'SELECT complete_onboarding($1, $2, $3, $4) AS made'
  const SHIP_SPEC = { name: 'New', speed: 2, cargo_capacity: 20 }
  const FACTORY = { factory_type: 'Wood', input_requirements: [], output_production: { item: 'Wood', quantity: 2 } }
  const owned = async (table) => Number((await rows(`SELECT count(*) AS n FROM ${table} WHERE player_id = $1`, [P2]))[0].n)

  it('gives the starting state once', async () => {
    const [{ made }] = await rows(CALL, [P2, 100, SHIP_SPEC, FACTORY])
    expect(made.ship).toMatchObject({ name: 'New', speed: 2, cargo_capacity: 20, status: 'READY' })
    expect(made.factory).toMatchObject({ factory_type: 'Wood', output_production: { item: 'Wood', quantity: 2 } })
    expect(await failure(CALL, [P2, 100, SHIP_SPEC, FACTORY])).toMatchObject({ code: 'GM400' })
    expect([await owned('ships'), await owned('factories')]).toEqual([2, 1]) // Skua is from the seed
  })

  it('leaves nothing behind when part of it fails', async () => {
    await failure(CALL, [P2, 100, SHIP_SPEC, { ...FACTORY, factory_type: null }])
    expect([await owned('ships'), await owned('factories')]).toEqual([1, 0])
    expect((await rows('SELECT gold, onboarding_complete FROM players WHERE id = $1', [P2]))[0]).toMatchObject({ gold: '50.00', onboarding_complete: false })
  })
})

describe('the game clock', () => {
  // now() doesn't move inside a transaction, so times can be compared exactly
  const set = (sql) => db.exec(`UPDATE game_clock SET ${sql}`)
  const clock = async () => (await rows(`
    SELECT current_day AS day, seconds_left, round(EXTRACT(EPOCH FROM next_day_at - now()))::int AS due_in FROM game_clock`))[0]
  const next = async (from = null) => (await rows('SELECT start_next_day($1) AS day', [from]))[0].day
  const at = (seconds) => `next_day_at = now() + interval '${seconds} seconds', seconds_left = NULL`

  it('starts a day when it is due, once, and queues its steps', async () => {
    await set(at(10))
    expect(await next()).toBeNull()
    await set(at(0))
    expect(await next()).toBe(2)
    expect(await next()).toBeNull()
    expect(await rows('SELECT day, step, status FROM game_day_steps ORDER BY step')).toEqual(
      ['exchange', 'factories', 'market', 'trades'].map((step) => ({ day: 2, step, status: 'waiting' })))
  })

  it('keeps to its schedule when on time, and restarts after downtime', async () => {
    await set(at(-20))
    await next()
    expect((await clock()).due_in).toBe(86400 - 20)
    await set(at(-3 * 86400))
    await next()
    expect(await clock()).toMatchObject({ day: 3, due_in: 86400 })
  })

  it('starts a day early once, and restarts the timer', async () => {
    await set(at(500))
    expect(await next(1)).toBe(2)
    expect((await clock()).due_in).toBe(86400)
    expect(await failure('SELECT start_next_day(1)')).toMatchObject({ code: 'GM400', message: 'Day 1 is already over' })
    expect((await clock()).day).toBe(2)
  })

  it('keeps the time left when paused, even if paused or resumed twice', async () => {
    await set(at(500))
    await db.query('SELECT pause_clock()')
    await db.query('SELECT pause_clock()')
    expect(await clock()).toEqual({ day: 1, seconds_left: 500, due_in: null })
    expect(await next()).toBeNull()
    await db.query('SELECT resume_clock()')
    await db.query('SELECT resume_clock()')
    expect(await clock()).toEqual({ day: 1, seconds_left: null, due_in: 500 })
  })

  it('stays paused when a day is run by hand', async () => {
    await set('next_day_at = NULL, seconds_left = 5')
    expect(await next(1)).toBe(2)
    expect(await clock()).toEqual({ day: 2, seconds_left: 86400, due_in: null })
  })

  it('counts the time already spent when the day length changes', async () => {
    await set(at(86400 - 1800)) // half an hour into the day
    await db.query('SELECT set_day_length(60)')
    expect((await clock()).due_in).toBe(1800)
    await db.query('SELECT set_day_length(10)')
    expect((await clock()).due_in).toBe(0)
    await set('next_day_at = NULL, seconds_left = 300')
    await db.query('SELECT set_day_length(20)')
    expect((await clock()).seconds_left).toBe(900)
  })
})

describe('adjust_player_gold', () => {
  it('stops at zero', async () => {
    const adjust = async (delta) => Number((await rows('SELECT adjust_player_gold($1, $2) AS gold', [P1, delta]))[0].gold)
    expect([await adjust(0.5), await adjust(-60), await adjust(3)]).toEqual([50.5, 0, 3])
  })
})

describe('free_ship', () => {
  const free = 'SELECT * FROM free_ship($1)'
  const trade = (status) => db.query(`INSERT INTO transactions (player_id, ship_id, transaction_type, actions, target_city_id, arrives_on_day, status)
    VALUES ($1, $2, 'BUY', '{}', $3, 9, $4)`, [P1, SHIP, PORT, status])
  const atSea = () => db.query(`UPDATE ships SET status = 'TRAVELING' WHERE id = $1`, [SHIP])

  it('cancels the trip and keeps the cargo aboard', async () => {
    await db.query('SELECT transfer_item($1, $2, $3, $4, $5)', [P1, 'Grain', 4, null, SHIP])
    await atSea()
    await trade('PENDING')
    await trade('COMPLETED')
    expect(await rows(free, [SHIP])).toMatchObject([{ id: SHIP, status: 'READY' }])
    expect(await aboard(SHIP)).toBe(4)
    expect(await rows('SELECT status, failure_reason FROM transactions ORDER BY status')).toEqual([
      { status: 'COMPLETED', failure_reason: null }, { status: 'FAILED', failure_reason: 'An admin cancelled this trip.' }])
  })

  it('frees a ship with no trade, but not one that is docked or being settled', async () => {
    expect(await failure(free, [SHIP])).toMatchObject({ code: 'GM400' })
    expect(await failure(free, [P1])).toMatchObject({ code: 'GM404' })
    await atSea()
    expect(await rows(free, [SHIP])).toHaveLength(1)
    await atSea()
    await trade('EXECUTING')
    expect(await failure(free, [SHIP])).toMatchObject({ code: 'GM400' })
  })
})

describe('the Exchange', () => {
  const sloop = { slot: 0, kind: 'ship', name: 'Sloop', spec: { speed: 2, cargo_capacity: 20 }, price: 30 }
  const mill = {
    slot: 1, kind: 'factory', name: 'Mill', price: 20,
    spec: { input_requirements: [{ item: 'Grain', quantity: 2 }], output_production: { item: 'Wood', quantity: 1 } },
  }
  const galleon = { ...sloop, slot: 2, name: 'Galleon', price: 500 }
  const BUY = 'SELECT buy_exchange_offer($1, $2, $3, $4, $5) AS bought'
  const REROLL = 'SELECT slot, name, rerolled FROM reroll_exchange($1, $2, $3, $4)'

  const stock = async (day, offers = [sloop, mill, galleon], player = P1) =>
    (await rows('SELECT stock_exchange($1, $2, $3) AS ok', [player, day, JSON.stringify(offers)]))[0].ok
  const offer = async (slot) => (await rows(`SELECT * FROM exchange_offers WHERE player_id = '${P1}' AND slot = $1`, [slot]))[0]
  const buy = async (slot, name = null) => (await rows(BUY, [P1, (await offer(slot)).id, 1, 3, name]))[0].bought
  const gold = async () => Number((await rows(`SELECT gold FROM players WHERE id = '${P1}'`))[0].gold)
  const owned = async (table) => Number((await rows(`SELECT count(*) AS n FROM ${table} WHERE player_id = '${P1}'`))[0].n)

  it('stocks a player once per restock, and replaces the old stock', async () => {
    expect(await stock(1)).toBe(true)
    expect(await stock(1, [galleon])).toBe(false)
    expect((await rows('SELECT slot, name, price FROM exchange_offers ORDER BY slot')).map((o) => [o.slot, o.name, Number(o.price)]))
      .toEqual([[0, 'Sloop', 30], [1, 'Mill', 20], [2, 'Galleon', 500]])
    expect(await stock(7, [mill])).toBe(true)
    expect(await rows('SELECT slot, stocked_day FROM exchange_offers')).toEqual([{ slot: 1, stocked_day: 7 }])
  })

  it('sells each offer once, for gold: a ship docked at home, or a building', async () => {
    await stock(1)
    expect(await buy(0, '  Swift ')).toMatchObject({
      kind: 'ship', price: 30, gold: 20,
      asset: { player_id: P1, name: 'Swift', speed: 2, cargo_capacity: 20, status: 'READY', current_city_id: HOME },
    })
    expect((await offer(0)).sold_on_day).toBe(3)
    expect(await failure(BUY, [P1, (await offer(0)).id, 1, 3, 'Again'])).toMatchObject({ code: 'GM400', message: 'You have already bought this' })

    expect(await buy(1)).toMatchObject({
      kind: 'factory', gold: 0,
      asset: { factory_type: 'Mill', input_requirements: mill.spec.input_requirements, output_production: mill.spec.output_production, active: true },
    })
    expect([await gold(), await owned('ships'), await owned('factories')]).toEqual([0, 3, 1])
  })

  it('refuses what a player cannot afford, an unnamed ship, an old stock and other players\' offers, and changes nothing', async () => {
    await stock(1)
    await stock(1, [sloop], P2)
    const others = (await rows(`SELECT id FROM exchange_offers WHERE player_id = '${P2}'`))[0].id
    for (const [args, error] of [
      [[P1, (await offer(2)).id, 1, 3, 'Big'], { code: 'GM400', message: 'Not enough gold: it costs 500' }],
      [[P1, (await offer(0)).id, 1, 3, ' '], { code: 'GM400', message: 'Name your new ship' }],
      [[P1, (await offer(0)).id, 7, 9, 'Late'], { code: 'GM400', message: 'That offer has expired: the Exchange has restocked' }],
      [[P1, others, 1, 3, 'Theft'], { code: 'GM404', message: 'Offer not found' }],
    ]) {
      expect(await failure(BUY, args)).toMatchObject(error)
    }
    expect([await gold(), await owned('ships'), Number((await rows('SELECT count(*) AS n FROM exchange_offers WHERE sold_on_day IS NOT NULL'))[0].n)]).toEqual([50, 2, 0])
  })

  it('rerolls the unsold offers once per restock, for gold', async () => {
    await stock(1)
    await buy(0, 'Swift')
    const fresh = JSON.stringify([0, 1, 2].map((slot) => ({ ...mill, slot, name: `New ${slot}` })))
    expect(await rows(REROLL, [P1, 1, 5, fresh])).toEqual([
      { slot: 0, name: 'Sloop', rerolled: false }, { slot: 1, name: 'New 1', rerolled: true }, { slot: 2, name: 'New 2', rerolled: true },
    ])
    expect(await gold()).toBe(15)
    expect(await failure(REROLL, [P1, 1, 5, fresh])).toMatchObject({ code: 'GM400', message: 'You have already rerolled this stock' })
    expect(await gold()).toBe(15)
  })

  it('refuses a reroll with no stock, nothing left to replace, or not enough gold', async () => {
    expect(await failure(REROLL, [P1, 1, 5, '[]'])).toMatchObject({ code: 'GM400', message: 'Your Exchange has no stock yet' })
    await stock(1, [sloop])
    expect(await failure(REROLL, [P1, 1, 50.5, '[]'])).toMatchObject({ code: 'GM400', message: 'Not enough gold: a reroll costs 50.5' })
    await buy(0, 'Swift')
    expect(await failure(REROLL, [P1, 1, 5, '[]'])).toMatchObject({ code: 'GM400', message: 'You have bought everything, so there is nothing to reroll' })
    expect(await gold()).toBe(20)
  })

  it('lets players read only their own offers', async () => {
    await stock(1)
    await stock(1, [sloop], P2)
    await db.exec(`SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${P2}'`)
    expect(await rows('SELECT player_id, name FROM exchange_offers')).toEqual([{ player_id: P2, name: 'Sloop' }])
  })
})

describe('reset_game', () => {
  const count = async (sql) => Number((await rows(`SELECT count(*) AS n FROM ${sql}`))[0].n)

  it('clears what players did, and keeps accounts and the world', async () => {
    await db.exec(`
      INSERT INTO factories (player_id, factory_type, output_production) VALUES ('${P1}', 'Wood', '{}');
      INSERT INTO ship_inventories (ship_id, item_name, quantity) VALUES ('${SHIP}', 'Grain', 3);
      INSERT INTO transactions (player_id, ship_id, transaction_type, actions, target_city_id, arrives_on_day) VALUES ('${P1}', '${SHIP}', 'BUY', '{}', '${PORT}', 9);
      INSERT INTO city_tags (name, description, is_admin_override) VALUES ('Trait', 'x', false), ('Event', 'x', false), ('Lasting', 'x', true), ('Brief', 'x', true);
      INSERT INTO city_tag_assignments (city_id, tag_id, is_permanent, expires_on_day)
        SELECT '${PORT}', id, name IN ('Trait', 'Lasting'), CASE WHEN name IN ('Event', 'Brief') THEN 9 END FROM city_tags;
      UPDATE price_sheets SET price = 99, stock_level = 5;
      UPDATE game_clock SET current_day = 8, day_length_minutes = 10;
      INSERT INTO game_day_steps (day, step, status) VALUES (8, 'market', 'done'), (8, 'trades', 'waiting');
      INSERT INTO exchange_offers (player_id, stocked_day, slot, kind, name, spec, price) VALUES ('${P1}', 7, 0, 'ship', 'Sloop', '{}', 1);
    `)
    expect(await rows('SELECT current_day, next_day_at, seconds_left FROM reset_game()')).toEqual([{ current_day: 1, next_day_at: null, seconds_left: 600 }])
    for (const table of ['ships', 'ship_inventories', 'factories', 'player_inventories', 'transactions', 'game_day_steps', 'exchange_offers']) {
      expect(await count(table), table).toBe(0)
    }
    expect(await count(`players WHERE gold = 0 AND NOT onboarding_complete AND home_port_id = '${HOME}'`)).toBe(2)
    expect((await rows('SELECT name FROM city_tags ORDER BY name')).map((t) => t.name)).toEqual(['Event', 'Lasting', 'Trait'])
    expect(await count('city_tag_assignments')).toBe(2)
    expect(await count('price_sheets p JOIN items i ON i.id = p.item_id WHERE p.price = i.base_price AND stock_level = 1')).toBe(6)

    // and everyone can start again
    await rows('SELECT complete_onboarding($1, 100, $2, $3)', [P1, { name: 'New', speed: 1, cargo_capacity: 5 }, { factory_type: 'Wood', input_requirements: [], output_production: {} }])
    expect(await count('ships')).toBe(1)
  })

  it('waits for a running day, but not for one that was cut off', async () => {
    const step = (age) => db.exec(`DELETE FROM game_day_steps; INSERT INTO game_day_steps (day, step, status, alive_at) VALUES (2, 'market', 'running', now() - interval '${age}')`)
    await step('5 seconds')
    expect(await failure('SELECT reset_game()')).toMatchObject({ code: 'GM400' })
    expect(await count('ships')).toBe(3)
    await step('2 minutes')
    await rows('SELECT reset_game()')
    expect(await count('ships')).toBe(0)
  })
})

describe('cities and items', () => {
  it('have a price for each other, even when retired', async () => {
    await db.exec(`UPDATE items SET active = false WHERE name = 'Iron'; INSERT INTO cities (name, location) VALUES ('New', '{"x":2,"y":2}')`)
    expect(await rows(`SELECT i.name FROM price_sheets p JOIN items i ON i.id = p.item_id JOIN cities c ON c.id = p.city_id WHERE c.name = 'New'`)).toHaveLength(3)
  })

  it('give new players an open home port, Katu if possible', async () => {
    const signUp = async (n) => {
      const id = `00000000-0000-0000-0000-0000000000f${n}`
      await db.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [id, `same@${n}.test`])
      await db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id])
      return (await rows('SELECT username, home_port_id, onboarding_complete FROM players WHERE id = $1', [id]))[0]
    }
    expect(await signUp(1)).toEqual({ username: 'same', home_port_id: HOME, onboarding_complete: false })
    await db.exec(`UPDATE cities SET active = false WHERE name = 'Katu'`)
    expect(await signUp(2)).toMatchObject({ username: 'same-000000', home_port_id: PORT })
  })
})

describe('create_player', () => {
  const player = async () => (await rows('SELECT username, gold::float AS gold, home_port_id, onboarding_complete FROM players WHERE id = $1', [P2]))[0]

  it('lets a deleted player start again', async () => {
    await db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [P2])
    await db.exec(`DELETE FROM players WHERE id = '${P2}'`) // their login stays

    expect(await rows('SELECT create_player($1) AS id', [P2])).toEqual([{ id: P2 }])
    expect(await player()).toEqual({ username: 'b', gold: 100, home_port_id: HOME, onboarding_complete: false })
    expect(await rows('SELECT create_player($1) AS id', [P2])).toEqual([{ id: P2 }]) // and again changes nothing
  })

  it('leaves an existing player alone, and refuses unconfirmed and unknown accounts', async () => {
    await db.exec(`UPDATE players SET gold = 7 WHERE id = '${P2}'`)
    await db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [P2])
    await rows('SELECT create_player($1)', [P2])
    expect(await player()).toMatchObject({ gold: 7 })

    const unconfirmed = '00000000-0000-0000-0000-0000000000e1'
    await db.query("INSERT INTO auth.users (id, email) VALUES ($1, 'new@x.test')", [unconfirmed])
    expect(await failure('SELECT create_player($1)', [unconfirmed])).toMatchObject({ code: 'GM400', message: 'Confirm your email address first' })
    expect(await failure('SELECT create_player($1)', ['00000000-0000-0000-0000-00000000dead'])).toMatchObject({ code: 'GM404' })
  })

  it('is for the backend only', async () => {
    expect((await rows("SELECT has_function_privilege('authenticated', 'create_player(uuid)', 'EXECUTE') AS ok"))[0].ok).toBe(false)
  })
})

describe('browser roles', () => {
  it('can only read, in every table and column, now and in tables made later', async () => {
    await db.exec('CREATE TABLE public.later_table (id INT)')
    const grants = await rows(`
      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated') AND privilege_type <> 'SELECT'
      UNION
      SELECT table_name, grantee, privilege_type FROM information_schema.column_privileges
       WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated') AND privilege_type <> 'SELECT'`)
    expect(grants).toEqual([])
  })
})

describe('functions', () => {
  it('all set their search_path, as the Supabase linter asks', async () => {
    expect(await rows(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')`)).toEqual([])
  })
})

describe('admin_audit_log', () => {
  it('keeps what an admin did after they are removed', async () => {
    await db.exec(`INSERT INTO admin_users (id, email, role) VALUES ('${P1}', 'a@x.test', 'admin');
      INSERT INTO admin_audit_log (admin_id, action, entity_type, entity_id) VALUES ('${P1}', 'CREATE', 'ship', 'x');
      DELETE FROM admin_users`)
    expect(await rows('SELECT admin_id FROM admin_audit_log')).toEqual([{ admin_id: P1 }])
  })
})

describe('access', () => {
  it.each(['anon', 'authenticated'])('%s cannot call the game functions', async (role) => {
    await db.exec(`SET LOCAL ROLE ${role}`)
    expect(await failure('SELECT transfer_item($1, $2, $3, $4, $5)', [P1, 'Grain', 1, null, SHIP])).toMatchObject({ code: '42501' })
    expect(await failure('SELECT complete_onboarding($1, 1, $2, $3)', [P2, {}, {}])).toMatchObject({ code: '42501' })
    for (const call of [
      'start_next_day(1)', 'pause_clock()', 'resume_clock()', 'set_day_length(1)', 'reset_game()', `free_ship('${SHIP}')`,
      `stock_exchange('${P1}', 1, '[]')`, `buy_exchange_offer('${P1}', '${P1}', 1, 1, 'x')`, `reroll_exchange('${P1}', 1, 0, '[]')`,
    ]) {
      expect(await failure(`SELECT ${call}`)).toMatchObject({ code: '42501' })
    }
    expect(await failure('UPDATE game_clock SET current_day = 99')).toMatchObject({ code: '42501' })
    expect(await failure('UPDATE map_config SET x_min = 0')).toMatchObject({ code: '42501' })
    expect(await failure('SELECT * FROM game_day_steps')).toMatchObject({ code: '42501' })
    expect(await rows('SELECT current_day FROM game_clock')).toHaveLength(1)
  })

  it.each(['anon', 'authenticated'])('%s can read the world, but not city sizes or tag effects', async (role) => {
    await db.exec(`SET LOCAL ROLE ${role}`)
    expect(await rows('SELECT id, name, location FROM cities WHERE active')).toHaveLength(2) // what the browser asks for
    expect(await rows('SELECT city_id, price, name FROM price_sheets JOIN items ON items.id = item_id')).toHaveLength(6)
    await rows('SELECT name, description FROM city_tags')
    for (const sql of ['SELECT size FROM cities', 'SELECT * FROM cities', 'SELECT effects FROM city_tags']) {
      expect(await failure(sql), sql).toMatchObject({ code: '42501' })
    }
  })
})

describe('migration 019', () => {
  it('turns every old factory input format into a list', async () => {
    const { db: old, migrate } = await createTestDatabase({ before: '000019' })
    await old.exec(SEED)
    const formats = [
      ['empty', {}],
      ['map', { Grain: 2, Iron: 1 }],
      ['single', { item: 'Grain', quantity: 2 }],
      ['list', [{ item: 'Grain', quantity: 2 }]],
      ['text', JSON.stringify({ Grain: 2 })],
      ['garbage', 'not json'],
    ]
    for (const [type, inputs] of formats) {
      await old.query('INSERT INTO factories (player_id, factory_type, input_requirements, output_production) VALUES ($1, $2, $3::text::jsonb, $4::text::jsonb)',
        [P1, type, JSON.stringify(inputs), JSON.stringify(type === 'text' ? '{"item":"Bread","quantity":1}' : { item: 'Bread', quantity: 1 })])
    }
    await migrate()
    const { rows: after } = await old.query('SELECT factory_type, input_requirements AS i, output_production AS o FROM factories')
    const got = Object.fromEntries(after.map((r) => [r.factory_type, r.i]))
    expect(got).toEqual({
      empty: [],
      map: expect.arrayContaining([{ item: 'Grain', quantity: 2 }, { item: 'Iron', quantity: 1 }]),
      single: [{ item: 'Grain', quantity: 2 }],
      list: [{ item: 'Grain', quantity: 2 }],
      text: [{ item: 'Grain', quantity: 2 }],
      garbage: [],
    })
    expect(after.every((r) => r.o.item === 'Bread')).toBe(true)
  }, 60000)
})

describe('migration 020', () => {
  it('clears trades and temporary tags, and keeps everything else', async () => {
    const { db: old, migrate } = await createTestDatabase({ before: '000020' })
    await old.exec(SEED)
    await old.exec(`
      INSERT INTO transactions (player_id, ship_id, transaction_type, actions, target_city_id, scheduled_date)
        VALUES ('${P1}', '${SHIP}', 'BUY', '{}', '${PORT}', '2030-01-01');
      UPDATE ships SET status = 'RETURNING' WHERE id = '${SHIP}';
      INSERT INTO ship_inventories (ship_id, item_name, quantity) VALUES ('${SHIP}', 'Grain', 3);
      INSERT INTO city_tags (name, description) VALUES ('Trait', 'x'), ('Event', 'x');
      INSERT INTO city_tag_assignments (city_id, tag_id, is_permanent, expires_at)
        SELECT '${PORT}', id, name = 'Trait', '2030-01-01' FROM city_tags;
    `)
    await migrate()
    const count = async (sql) => Number((await old.query(`SELECT count(*) AS n FROM ${sql}`)).rows[0].n)
    expect(await count('transactions')).toBe(0)
    expect(await count('city_tag_assignments')).toBe(1)
    expect(await count("ships WHERE status = 'READY'")).toBe(3)
    expect(await count('ship_inventories WHERE quantity = 3')).toBe(1)
    expect(await count('player_inventories')).toBe(1)
    expect(await count("configurations WHERE key LIKE 'cron%'")).toBe(0)
    expect(await count('game_clock WHERE current_day = 1 AND day_length_minutes = 1440 AND next_day_at > now()')).toBe(1)
  }, 60000)
})

describe('migration 022', () => {
  const none = { goods: {}, tags: {} }

  it('keeps prices where they are, and gives tags their new effects', async () => {
    const { db: old, migrate } = await createTestDatabase({ before: '000022' })
    await old.exec(SEED)
    await old.exec(`
      INSERT INTO items (name, base_price) VALUES ('Zerikanium', 270), ('Free', 0);
      UPDATE price_sheets SET price = 20, integral = 3 WHERE item_id = (SELECT id FROM items WHERE name = 'Grain');
      UPDATE price_sheets SET price = 297 WHERE item_id = (SELECT id FROM items WHERE name = 'Zerikanium');
      INSERT INTO city_tags (name, description, effects, is_admin_override) VALUES
        ('Mining', 'x', '{"goods": {"Stone": -0.1}, "tags": {}}', false),
        ('Mine', 'x', '{"goods": {"Grain": 0.5}, "tags": {"Food": 1}}', false),
        ('Drought', 'x', '{"goods": {"Grain": 9}, "tags": {}}', true);
    `)
    await migrate()
    const all = async (sql) => (await old.query(sql)).rows

    const sheets = await all(`SELECT i.name, i.base_price::float AS base, p.price::float AS price, p.stock_level::float AS level
      FROM price_sheets p JOIN items i ON i.id = p.item_id JOIN cities c ON c.id = p.city_id WHERE c.name = 'Katu'`)
    expect(Object.fromEntries(sheets.map((s) => [s.name, s.price]))).toEqual({ Grain: 20, Wood: 10, Iron: 30, Zerikanium: 110, Free: 0 })
    const { priceAt } = require('../game/pricing')
    for (const s of sheets.filter((row) => row.base > 0)) expect(priceAt({ basePrice: s.base, level: s.level }), s.name).toBe(s.price)

    const effects = Object.fromEntries((await all('SELECT name, effects FROM city_tags')).map((t) => [t.name, t.effects]))
    expect(effects.Mining.supply.goods).toMatchObject({ Stone: 0.1, Zerikanium: 0.1 })
    expect(effects.Mine).toEqual({ supply: none, demand: { goods: { Grain: 0.5 }, tags: { Food: 1 } } })
    expect(effects.Drought).toEqual({ supply: none, demand: { goods: { Grain: 9 }, tags: {} } }) // an admin's own, with the same name
    expect(await all("SELECT key, value FROM configurations WHERE key IN ('normal_stock', 'random_tag_chance') ORDER BY key")).toEqual([
      { key: 'normal_stock', value: 600 }, { key: 'random_tag_chance', value: 0.2 },
    ])
  }, 60000)

  it('leaves an existing game with the same tags and city sizes as seed.sql', async () => {
    const seed = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../supabase/seed.sql'), 'utf8')
    const read = async (database) => ({
      tags: (await database.query("SELECT name, effects FROM city_tags WHERE name NOT IN ('Guarded Mines', 'Storm-Wrecked') ORDER BY name")).rows, // from migrations 023 and 024
      cities: (await database.query('SELECT name, size::float AS size FROM cities ORDER BY name')).rows,
    })
    const { db: fresh } = await createTestDatabase()
    await fresh.exec(seed)
    const expected = await read(fresh)
    expect(expected.tags).toHaveLength(41)

    const { db: old, migrate } = await createTestDatabase({ before: '000022' })
    for (const { name } of expected.tags) await old.query("INSERT INTO city_tags (name, description) VALUES ($1, 'x')", [name])
    for (const { name } of expected.cities) await old.query("INSERT INTO cities (name, location) VALUES ($1, '{}')", [name])
    await migrate()
    expect(await read(old)).toEqual(expected)
  }, 60000)
})

describe('migration 023', () => {
  const read = async (database) => (await database.query(`
    SELECT i.base_price::float AS base, p.price::float AS price, s.name AS seller,
           (SELECT json_agg(json_build_array(t.name, t.description, t.effects, t.can_be_permanent, t.can_be_event, a.is_permanent))
              FROM city_tag_assignments a JOIN city_tags t ON t.id = a.tag_id WHERE a.city_id = c.id AND t.name = 'Guarded Mines') AS tag
      FROM items i JOIN price_sheets p ON p.item_id = i.id JOIN cities c ON c.id = p.city_id LEFT JOIN cities s ON s.id = i.only_sold_in
     WHERE i.name = 'Zerikanium' AND c.name IN ('Blazefin Isles', 'Blue Harbor') ORDER BY c.name`)).rows

  it('leaves an existing game with the same Zerikanium as seed.sql', async () => {
    const { db: fresh } = await createTestDatabase()
    await fresh.exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../supabase/seed.sql'), 'utf8'))
    const expected = await read(fresh)
    expect(expected).toMatchObject([{ base: 270, price: 270, seller: 'Blazefin Isles', tag: [expect.arrayContaining(['Guarded Mines'])] }, { seller: 'Blazefin Isles', tag: null }])

    const { db: old, migrate } = await createTestDatabase({ before: '000023' })
    await old.exec(SEED)
    await old.exec(`
      INSERT INTO cities (name, location) VALUES ('Blazefin Isles', '{}');
      INSERT INTO items (name, base_price) VALUES ('Zerikanium', 100);
      UPDATE price_sheets p SET price = 144 FROM cities c, items i
       WHERE c.id = p.city_id AND i.id = p.item_id AND c.name = 'Blue Harbor' AND i.name = 'Zerikanium';
    `)
    await migrate()
    expect(await read(old)).toEqual([expected[0], { ...expected[1], price: 388.8 }])
    expect((await old.query("SELECT name FROM items WHERE only_sold_in IS NULL ORDER BY name")).rows.map((i) => i.name)).toEqual(['Grain', 'Iron', 'Wood'])
    // Players' browsers read it, to show what each city sells
    expect((await old.query("SELECT has_column_privilege('anon', 'items', 'only_sold_in', 'SELECT') AS ok")).rows[0].ok).toBe(true)
  }, 60000)

  it('changes nothing in a game without Blazefin Isles', async () => {
    const { db: old, migrate } = await createTestDatabase({ before: '000023' })
    await old.exec(SEED)
    await old.exec("INSERT INTO items (name, base_price) VALUES ('Zerikanium', 100)")
    await migrate()
    expect(await read(old)).toEqual([{ base: 100, price: 100, seller: null, tag: null }])
    expect((await old.query("SELECT name FROM city_tags WHERE name = 'Guarded Mines'")).rows).toEqual([])
  }, 60000)
})

describe('migration 024', () => {
  const read = async (database) => (await database.query(
    "SELECT name, description, effects, can_be_permanent, can_be_event FROM city_tags WHERE name = 'Storm-Wrecked'")).rows

  it('gives an existing game the Storm-Wrecked tag from seed.sql', async () => {
    const { db: fresh } = await createTestDatabase()
    await fresh.exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../supabase/seed.sql'), 'utf8'))
    const expected = await read(fresh)
    expect(expected).toHaveLength(1)

    const { db: old, migrate } = await createTestDatabase({ before: '000024' })
    await old.exec(SEED)
    await migrate()
    expect(await read(old)).toEqual(expected)
  }, 60000)

  it('changes nothing in a database without cities', async () => {
    const { db: empty } = await createTestDatabase()
    expect(await read(empty)).toEqual([])
  }, 60000)
})

describe('migration 028', () => {
  it('replaces Coal with Wood in item components', async () => {
    const { db: old, migrate } = await createTestDatabase({ before: '000028' })
    await old.exec(`INSERT INTO items (name, base_price, components) VALUES
      ('Tools', 80, ARRAY['Iron', 'Wood', 'Coal']), ('Charcoal', 5, ARRAY['Coal']), ('Flour', 15, ARRAY['Grain'])`)
    await migrate()
    expect((await old.query('SELECT name, components FROM items ORDER BY name')).rows).toEqual([
      { name: 'Charcoal', components: ['Wood'] }, { name: 'Flour', components: ['Grain'] }, { name: 'Tools', components: ['Iron', 'Wood'] },
    ])
  }, 60000)

  it('saves the same exchange setting as the backend uses by default', async () => {
    const { EXCHANGE_DEFAULT } = require('../game/exchangeDefaults')
    expect((await rows("SELECT value FROM configurations WHERE key = 'exchange'"))[0].value).toEqual(EXCHANGE_DEFAULT)
  })
})
