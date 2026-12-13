import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { createRequire } from 'module'

// The whole Express app over HTTP, with an in-memory database. The token is the
// user's ID. Nothing here contacts a real project.
process.env.SUPABASE_URL ||= 'http://localhost'
process.env.SUPABASE_ANON_KEY ||= 'test'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test'
process.env.FRONTEND_URL ||= 'http://localhost'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const original = { from: supabase.from, rpc: supabase.rpc, createUserClient: supabase.createUserClient }
supabase.createUserClient = () => ({ auth: { getClaims: async (token) => ({ data: { claims: { sub: token } }, error: null }) } })
const { app } = require('../index')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')

let server
let fake

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
})
afterAll(() => {
  server.close()
  Object.assign(supabase, original)
})

beforeEach(() => {
  fake = createFakeSupabase({
    admin_users: [{ id: 'admin', role: 'admin' }],
    admin_audit_log: [],
    players: [
      { id: 'p1', email: 'ann_1@example.com', gold: 100, home_port_id: 'home', archived: false, onboarding_complete: false },
      { id: 'gone', email: 'ann21@example.com', gold: 5, home_port_id: 'home', archived: true, onboarding_complete: true },
    ],
    cities: [{ id: 'home', name: 'Home', location: { x: 0, y: 0 } }],
    items: [{ id: 'i1', name: 'Grain', active: true }],
    ships: [{ id: 's1', player_id: 'p1', name: 'Gull', speed: 1, cargo_capacity: 10, status: 'READY' }],
    ship_inventories: [{ id: 'si', ship_id: 's1', item_name: 'Grain', quantity: 6 }],
    transactions: [],
    configurations: [{ key: 'max_trade_actions', value: 10 }],
    city_tags: [],
      game_clock: [{ current_day: 4, day_length_minutes: 60, next_day_at: '2999-01-01T00:00:00Z', seconds_left: null }],
    city_tag_assignments: [],
  })
  supabase.from = fake.client.from
  supabase.rpc = fake.client.rpc
})

async function call(user, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user && { Authorization: `Bearer ${user}` }) },
    body: body && JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}
const audits = () => fake.tables().admin_audit_log

describe('player routes', () => {
  const transfer = { ship_id: 's1', item_name: 'Grain', quantity: 2, direction: 'to_player' }

  it('refuse archived players, and accounts without a player', async () => {
    expect(await call('gone', 'POST', '/inventory/transfer', transfer)).toMatchObject({ status: 403, body: { error: 'This account is archived' } })
    expect((await call('gone', 'POST', '/transactions', {})).status).toBe(403)
    expect((await call('gone', 'POST', '/onboarding/complete', { ship_name: 'X' })).status).toBe(403)
    expect((await call('nobody', 'POST', '/inventory/transfer', transfer)).status).toBe(404)
    expect((await call(null, 'POST', '/inventory/transfer', transfer)).status).toBe(401)
    expect(fake.rpcCalls).toEqual([])
  })

  it.each([
    ['to_player', { p_from_ship: 's1', p_to_ship: null }],
    ['to_ship', { p_from_ship: null, p_to_ship: 's1' }],
    ['ship_to_ship', { p_from_ship: 's1', p_to_ship: 's2' }],
  ])('transfer %s', async (direction, ships) => {
    fake.onRpc('transfer_item', () => ({ data: null, error: null }))
    const res = await call('p1', 'POST', '/inventory/transfer', { ...transfer, direction, destination_ship_id: 's2' })
    expect(res.status).toBe(200)
    expect(fake.rpcCalls[0].args).toMatchObject({ p_player_id: 'p1', p_item_name: 'Grain', p_quantity: 2, ...ships })
  })

  it('reject bad transfers with a message', async () => {
    for (const bad of [{ quantity: -1 }, { quantity: 1.5 }, { direction: 'toString' }, { direction: 'ship_to_ship' }, { item_name: '' }, { ship_id: undefined }]) {
      const res = await call('p1', 'POST', '/inventory/transfer', { ...transfer, ...bad })
      expect(res).toMatchObject({ status: 400, body: { error: expect.any(String) } })
    }
  })

  it('pass on messages from our database functions, but not database errors', async () => {
    fake.onRpc('transfer_item', () => ({ data: null, error: { code: 'GM400', message: 'Not enough Grain to move' } }))
    expect(await call('p1', 'POST', '/inventory/transfer', transfer)).toMatchObject({ status: 400, body: { error: 'Not enough Grain to move' } })
    fake.onRpc('transfer_item', () => ({ data: null, error: { code: '42P01', message: 'secret table missing' } }))
    const res = await call('p1', 'POST', '/inventory/transfer', transfer)
    expect(res).toMatchObject({ status: 500, body: { error: 'Internal server error' } })
  })

  it('report onboarding status even without a player', async () => {
    expect((await call('p1', 'GET', '/onboarding/status')).body).toEqual({ onboarding_complete: false, player_exists: true })
    expect((await call('nobody', 'GET', '/onboarding/status')).body).toEqual({ onboarding_complete: null, player_exists: false })
  })
})

describe('admin routes', () => {
  const ship = { player_id: 'p1', name: 'Tern', speed: 2, cargo_capacity: 20 }

  it('are for admins only', async () => {
    for (const path of ['cities', 'city-tags', 'configurations', 'items', 'players/search?q=ann', 'price-overrides', 'stats', 'inventory/ship/s1']) {
      expect((await call('p1', 'GET', `/admin/${path}`)).status, path).toBe(403)
    }
    expect((await call('p1', 'POST', '/admin/ships', ship)).status).toBe(403)
    expect((await call('p1', 'POST', '/admin/clock/run-day')).status).toBe(403)
    expect((await call('admin', 'GET', '/admin/users')).status).toBe(403) // super admins only
  })

  it('send one error shape', async () => {
    const res = await call('admin', 'POST', '/admin/ships', { ...ship, speed: 0, name: '' })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Name.*Speed/)
    expect(res.body.errors).toBeUndefined()
  })

  it('record the change, and still succeed if recording it fails', async () => {
    expect((await call('admin', 'POST', '/admin/ships', ship)).status).toBe(201)
    expect(audits()).toMatchObject([{ admin_id: 'admin', action: 'CREATE', entity_type: 'ship' }])

    fake.failTable('insert', 'admin_audit_log')
    expect((await call('admin', 'POST', '/admin/ships', ship)).status).toBe(201)
    expect(fake.tables().ships).toHaveLength(3)
    expect(audits()).toHaveLength(1)
  })

  it('delete ships that have only finished trades', async () => {
    fake.tables().transactions.push({ id: 't1', ship_id: 's1', status: 'PENDING' })
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(400)
    fake.tables().transactions[0].status = 'COMPLETED'
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(200)
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(404)
  })

  it('add items as a change, within the cargo space', async () => {
    expect(await call('admin', 'POST', '/admin/inventory/ship/s1', { item_name: 'Grain', quantity: 4 })).toMatchObject({ status: 201, body: { quantity: 10 } })
    expect((await call('admin', 'POST', '/admin/inventory/ship/s1', { item_name: 'Grain', quantity: 1 })).body.error).toMatch(/Remaining capacity: 0/)
    expect((await call('admin', 'PUT', '/admin/inventory/ship/s1/Grain', { quantity: 3 })).body).toMatchObject({ quantity: 3 })
    expect((await call('admin', 'POST', '/admin/inventory/player/p1', { item_name: 'Grain', quantity: 500 })).status).toBe(201)
  })

  it('search players literally, hiding archived ones', async () => {
    const emails = async (query) => (await call('admin', 'GET', `/admin/players/search?q=${query}`)).body.map((p) => p.email)
    expect(await emails('ANN')).toEqual(['ann_1@example.com'])
    expect(await emails('ann&includeArchived=true')).toHaveLength(2)
    expect(await emails('n_1&includeArchived=true')).toEqual(['ann_1@example.com'])
  })

  it('only accept a whole number of trade actions', async () => {
    for (const value of [0, 2.5, '5', null]) {
      expect((await call('admin', 'PUT', '/admin/configurations/max_trade_actions', { value })).status).toBe(400)
    }
    expect((await call('admin', 'PUT', '/admin/configurations/max_trade_actions', { value: 3 })).body).toMatchObject({ value: 3 })
    expect(audits()).toMatchObject([{ details: { previous_value: 10, new_value: 3 } }])
  })

  it('do not let a tag edit change fields that are not editable', async () => {
    fake.tables().city_tags.push({ id: 't1', name: 'Port', description: 'A port', effects: { goods: {}, tags: {} }, active: true })
    await call('admin', 'PUT', '/admin/city-tags/t1', { name: 'Harbor', active: false, id: 'other' })
    expect(fake.tables().city_tags[0]).toMatchObject({ id: 't1', name: 'Harbor', active: true })
  })

  it('run the next day once, however often it is asked', async () => {
    const [first, second] = await Promise.all([1, 2].map(() => call('admin', 'POST', '/admin/clock/run-day', { day: 4 })))
    expect(first).toMatchObject({ status: 200, body: { clock: { current_day: 5 }, steps: [{ step: 'market', status: 'done' }, { step: 'trades' }, { step: 'factories' }] } })
    expect(second.status).toBe(400)
    expect((await call('admin', 'POST', '/admin/clock/run-day', {})).status).toBe(400)
    expect(audits()).toMatchObject([{ entity_type: 'game_day', entity_id: '5' }])
    expect((await call('admin', 'GET', '/admin/clock')).body).toMatchObject({ clock: { current_day: 5 }, steps: [{}, {}, {}] })
  })

  it('only accept a sensible day length', async () => {
    for (const minutes of [0, 1.5, '60', 43201, undefined]) {
      expect((await call('admin', 'PUT', '/admin/clock/day-length', { minutes })).status).toBe(400)
    }
  })
})
