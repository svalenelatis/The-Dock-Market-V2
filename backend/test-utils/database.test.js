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
      ['factories', 'market', 'trades'].map((step) => ({ day: 2, step, status: 'waiting' })))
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

describe('access', () => {
  it.each(['anon', 'authenticated'])('%s cannot call the game functions', async (role) => {
    await db.exec(`SET LOCAL ROLE ${role}`)
    expect(await failure('SELECT transfer_item($1, $2, $3, $4, $5)', [P1, 'Grain', 1, null, SHIP])).toMatchObject({ code: '42501' })
    expect(await failure('SELECT complete_onboarding($1, 1, $2, $3)', [P2, {}, {}])).toMatchObject({ code: '42501' })
    for (const call of ['start_next_day(1)', 'pause_clock()', 'resume_clock()', 'set_day_length(1)']) {
      expect(await failure(`SELECT ${call}`)).toMatchObject({ code: '42501' })
    }
    expect(await failure('UPDATE game_clock SET current_day = 99')).toMatchObject({ code: '42501' })
    expect(await failure('SELECT * FROM game_day_steps')).toMatchObject({ code: '42501' })
    expect(await rows('SELECT current_day FROM game_clock')).toHaveLength(1)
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
