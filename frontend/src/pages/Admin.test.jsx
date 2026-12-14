import { createRequire } from 'module'
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, configure } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// These use the panel the way an admin does, against the real backend routes with
// an in-memory database. So a form that sends something its route doesn't accept
// fails here. They need `npm install` in backend/ too.

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ session: { access_token: 'boss' }, user: { id: 'boss' } }) }))
vi.mock('../hooks/useAdminRole', () => ({ useAdminRole: () => ({ role: 'super_admin', loading: false, error: null }) }))

// Real requests, which are slow while the other test files are starting
configure({ asyncUtilTimeout: 5000 })
vi.setConfig({ testTimeout: 30000 })

const require = createRequire(import.meta.url)
let server
let Admin
let fake

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent'
  server = await require('../../../backend/test-utils/testServer.js').startTestServer()
  vi.stubEnv('VITE_API_URL', server.url)
  Admin = (await import('./Admin')).default
}, 60000)
afterAll(() => server.close())
afterEach(cleanup)

beforeEach(() => {
  const trait = { id: 't1', name: 'Mining', description: 'Mines', effects: { supply: { goods: { Iron: 0.25 }, tags: {} }, demand: { goods: {}, tags: {} } }, active: true, is_admin_override: false, can_be_permanent: true, can_be_event: false }
  fake = server.useDatabase({
    admin_users: [{ id: 'boss', email: 'boss@x.test', role: 'super_admin' }],
    admin_audit_log: [],
    players: [
      { id: 'p1', email: 'ann@x.test', username: 'ann', gold: 100, home_port_id: 'c1', onboarding_complete: true, archived: false },
      { id: 'p2', email: 'old@x.test', username: 'old', gold: 1, home_port_id: 'c1', onboarding_complete: true, archived: true },
    ],
    player_inventories: [{ id: 'pi', player_id: 'p1', item_name: 'Grain', quantity: 5 }],
    ships: [{ id: 's1', player_id: 'p1', name: 'Gull', speed: 1, cargo_capacity: 10, status: 'TRAVELING' }],
    ship_inventories: [],
    factories: [{ id: 'f1', player_id: 'p1', factory_type: 'Farm', input_requirements: [], output_production: { item: 'Grain', quantity: 2 }, active: true }],
    transactions: [{ id: 'tx', player_id: 'p1', ship_id: 's1', status: 'PENDING', arrives_on_day: 6, cities: { name: 'Port' } }],
    items: [
      { id: 'i1', name: 'Grain', base_price: 10, tags: ['Food'], components: [], active: true },
      { id: 'i2', name: 'Iron', base_price: 30, tags: ['Metal'], components: [], active: true },
    ],
    cities: [
      { id: 'c1', name: 'Katu', size: 2, volatility: 0.1, location: { x: 0, y: 0 }, active: true },
      { id: 'c2', name: 'Port', size: 0.5, volatility: 0.1, location: { x: 9, y: 0 }, active: true, city_tag_assignments: [{ id: 'a1', tag_id: 't1', is_permanent: true, city_tags: trait }] },
    ],
    city_tags: [trait],
    city_tag_assignments: [{ id: 'a1', city_id: 'c2', tag_id: 't1', is_permanent: true, active: true, expires_on_day: null, city_tags: trait }],
    price_sheets: [{ id: 'ps', city_id: 'c2', item_id: 'i2', price: 30, stock_level: 1, items: { name: 'Iron', base_price: 30, tags: ['Metal'], active: true } }],
    map_config: [{ id: 'm', x_min: -5, x_max: 5, y_min: -5, y_max: 5 }],
    configurations: [],
    game_clock: [{ current_day: 4, day_length_minutes: 60, next_day_at: '2999-01-01T00:00:00Z', seconds_left: null }],
  })
})

const table = (name) => fake.tables()[name]
const button = (name, where = screen) => where.findByRole('button', { name })
const click = async (name, where) => fireEvent.click(await button(name, where))
const fill = (label, value, where = screen) => fireEvent.change(where.getByLabelText(label), { target: { value } })
const card = async (name) => within(await screen.findByRole('group', { name }))
const confirm = async (name) => click(name, within(await screen.findByRole('dialog')))
/** Wait until something is saved. */
const saved = (check) => waitFor(check)

async function open(...tabs) {
  render(<QueryClientProvider client={new QueryClient()}><Admin /></QueryClientProvider>)
  for (const tab of tabs) await click(tab)
}
async function openPlayer() {
  await open('Players')
  await click(/ann@x.test/)
  await screen.findByText('Gold: 100')
}

describe('Overview', () => {
  it('shows totals, and resets only after typing RESET', async () => {
    fake.onRpc('reset_game', () => ({ data: { current_day: 1 }, error: null }))
    await open()
    expect((await screen.findByText(/ships \(/)).textContent).toBe('1 ships (1 at sea)')
    await click('Reset the game', within(screen.getByRole('region', { name: 'Danger zone' })))
    fill('Type RESET to confirm', 'yes')
    await click('Delete and start over')
    expect((await screen.findByRole('alert')).textContent).toBe('Type RESET to confirm')
    expect(fake.rpcCalls).toEqual([])
    fill('Type RESET to confirm', 'RESET')
    await click('Delete and start over')
    await saved(() => expect(fake.rpcCalls).toMatchObject([{ fn: 'reset_game' }]))
  })
})

describe('Players', () => {
  it('searches, and includes archived players when asked', async () => {
    await open('Players')
    await button(/ann@x.test/)
    expect(screen.queryByText(/old@x.test/)).toBeNull()
    fireEvent.click(screen.getByLabelText('Include archived'))
    await button(/old@x.test/)
    fill('Search by email', 'old')
    await saved(() => expect(screen.queryByText(/ann@x.test/)).toBeNull())
  })

  it('gives gold, and keeps showing the ships and factories', async () => {
    await openPlayer()
    fireEvent.change(screen.getAllByLabelText(/^Amount to add/)[0], { target: { value: '25' } })
    await click('Change gold')
    await screen.findByText('Gold: 125')
    await card('Gull')
    await card('Farm')
  })

  it('takes items', async () => {
    await openPlayer()
    fill('Item', 'Grain')
    fireEvent.change(screen.getAllByLabelText(/^Amount to add/)[1], { target: { value: '-2' } })
    await click('Change inventory')
    await screen.findByText('Grain × 3')
  })

  it('changes the home port, archives and deletes', async () => {
    await openPlayer()
    fill('City', 'c2')
    await click('Save home port')
    await saved(() => expect(table('players')[0].home_port_id).toBe('c2'))
    const danger = within(screen.getByRole('region', { name: 'Danger zone' }))
    await click('Archive', danger)
    await confirm('Archive')
    await click('Bring back from archive', danger)
    await button('Archive')
    expect(table('players')[0].archived).toBe(false)
    await click('Delete player', danger)
    await confirm('Delete player')
    await saved(() => expect(table('players').map((p) => p.id)).toEqual(['p2']))
  })

  it('gives, edits, loads, frees and deletes ships', async () => {
    fake.onRpc('free_ship', () => {
      Object.assign(table('ships')[0], { status: 'READY' })
      table('transactions')[0].status = 'FAILED'
      return { data: table('ships')[0], error: null }
    })
    await openPlayer()
    await screen.findByText('Sailing to Port, arrives on day 6. Speed 1.')
    await click('Give a ship')
    fill('Name', 'Tern')
    fill('Cargo space', '20')
    await click('Give ship')
    await saved(() => expect(table('ships')[1]).toMatchObject({ player_id: 'p1', name: 'Tern', speed: 1, cargo_capacity: 20 }))

    const gull = await card('Gull')
    await click('Edit ship', gull)
    fill('Speed', '3', gull)
    await click('Save ship', gull)
    await saved(() => expect(table('ships')[0].speed).toBe(3))

    await click('Change cargo', gull)
    fill('Item', 'Iron', gull)
    fill(/^Amount to add/, '11', gull)
    await click('Change cargo', gull)
    expect((await gull.findByRole('alert')).textContent).toMatch(/room for 10 more/)
    fill(/^Amount to add/, '4', gull)
    await click('Change cargo', gull)
    await saved(() => expect(table('ship_inventories')).toMatchObject([{ ship_id: 's1', item_name: 'Iron', quantity: 4 }]))

    await click('Free ship', gull)
    await confirm('Free ship')
    await gull.findByText('Docked. Speed 3.')
    await click('Delete ship', gull)
    await confirm('Delete ship')
    await saved(() => expect(table('ships').map((s) => s.name)).toEqual(['Tern']))
  })

  it('gives, edits, pauses and deletes factories', async () => {
    await openPlayer()
    await click('Give a factory')
    fill('Name', 'Forge')
    fill('Makes', 'Gold')
    fill('How many each day', '7')
    await click('Add')
    fill('Item 1', 'Iron')
    fill('Amount 1', '2')
    await click('Give factory')
    await saved(() => expect(table('factories')[1]).toMatchObject({
      player_id: 'p1', factory_type: 'Forge', input_requirements: [{ item: 'Iron', quantity: 2 }], output_production: { item: 'Gold', quantity: 7 }, active: true,
    }))

    const farm = await card('Farm')
    await click('Edit factory', farm)
    fill('How many each day', '9', farm)
    await click('Save factory', farm)
    await farm.findByText(/Makes Grain × 9/)
    await click('Pause factory', farm)
    await button('Start factory', farm)
    expect(table('factories')[0]).toMatchObject({ active: false, output_production: { item: 'Grain', quantity: 9 } })
    await click('Delete factory', farm)
    await confirm('Delete factory')
    await saved(() => expect(table('factories')).toHaveLength(1))
  })
})

describe('Market', () => {
  it('shows targets and sets a price', async () => {
    await open('Market')
    fireEvent.change(await screen.findByLabelText('City'), { target: { value: 'c2' } })
    await screen.findByText('24.54') // 30 ÷ 1.25^0.9
    await screen.findByText('300 of 300')
    fill('New price of Iron', '45.5')
    await click('Set')
    await screen.findByText('45.5')
    await screen.findByText('189 of 300')
    expect(table('price_sheets')[0].price).toBe(45.5)
  })

  it('adds a market event that changes supply and demand', async () => {
    await open('Market')
    await click('Add a market event')
    const form = within(screen.getByText('Add a market event').parentElement)
    const supply = within(form.getByRole('group', { name: 'Effect on supply' }))
    const demand = within(form.getByRole('group', { name: 'Effect on demand' }))
    fill('City', 'c1', form)
    fill('Name', 'Festival', form)
    fill('Description', 'A party', form)
    await click('Add', demand)
    await click('Add', demand)
    fill('Item 1', 'goods:Grain', demand)
    fill('Amount 1', '0.5', demand)
    fill('Item 2', 'tags:Metal', demand)
    fill('Amount 2', '-1', demand)
    await click('Add', supply)
    fill('Item 1', 'goods:Iron', supply)
    fill('Amount 1', '-0.4', supply)
    fill('Days it lasts', '3', form)
    await click('Add event', form)
    await saved(() => expect(table('city_tags')[1]).toMatchObject({ name: 'Festival', is_admin_override: true, effects: { supply: { goods: { Iron: -0.4 }, tags: {} }, demand: { goods: { Grain: 0.5 }, tags: { Metal: -1 } } } }))
    expect(table('city_tag_assignments')[1]).toMatchObject({ city_id: 'c1', is_permanent: false, expires_on_day: 7 })
  })

  it('ends and removes market events', async () => {
    const tag = { id: 'o', name: 'Festival', description: 'A party', effects: { supply: { goods: {}, tags: {} }, demand: { goods: { Grain: 1 }, tags: {} } }, is_admin_override: true, active: true }
    table('city_tags').push(tag)
    table('city_tag_assignments').push({ id: 'ao', city_id: 'c1', tag_id: 'o', is_permanent: true, active: true, cities: { name: 'Katu' }, city_tags: tag })
    await open('Market')
    const override = await card('Festival in Katu')
    await click('End after the next day', override)
    await override.findByText('Demand: Grain +1. (until day 5)')
    await click('Remove now', override)
    await confirm('Remove now')
    await saved(() => expect(table('city_tags').map((t) => t.id)).toEqual(['t1']))
  })
})

describe('World', () => {
  it('adds, edits and retires items', async () => {
    await open('World')
    await click('Add an item')
    fill('Name', 'Coal')
    fill('Base price', '12')
    fill('Categories', 'Metal, Fuel,')
    await click('Add item')
    await saved(() => expect(table('items')[2]).toMatchObject({ name: 'Coal', base_price: 12, tags: ['Metal', 'Fuel'], components: [], only_sold_in: null }))

    const grain = await card('Grain')
    await click('Edit item', grain)
    expect(grain.queryByLabelText('Name')).toBeNull()
    fill('Base price', '11', grain)
    fill('Only sold in', 'c2', grain)
    await click('Save item', grain)
    await grain.findByText('Base price 11. Food. Only sold in Port.')
    expect(table('items')[0].only_sold_in).toBe('c2')
    await click('Edit item', grain)
    fill('Only sold in', '', grain)
    await click('Save item', grain)
    await grain.findByText('Base price 11. Food.')
    expect(table('items')[0].only_sold_in).toBeNull()
    await click('Retire', grain)
    await confirm('Retire')
    await click('Bring back', grain)
    await button('Retire', grain)
  })

  it('adds, edits, tags and retires cities', async () => {
    await open('World', 'Cities')
    await click('Add a city')
    fill('Name', 'Reef')
    fill('Map position, x', '-1.5')
    fill('Map position, y', '2')
    fill('Size', '1.5')
    await click('Add city')
    await saved(() => expect(table('cities')[2]).toMatchObject({ name: 'Reef', size: 1.5, volatility: 0.1, location: { x: -1.5, y: 2 } }))

    const katu = await card('Katu')
    await click('Edit city', katu)
    fill('Size', '3', katu)
    fill('Volatility', '0.3', katu)
    await click('Save city', katu)
    await katu.findByText(/Size 3\. Volatility 0.3/)
    await click('Add a tag or event', katu)
    fill('Tag', 't1', katu)
    fireEvent.click(katu.getByLabelText('Permanent'))
    fill('Days it lasts', '2', katu)
    await click('Add tag', katu)
    await saved(() => expect(table('city_tag_assignments')[1]).toMatchObject({ city_id: 'c1', tag_id: 't1', is_permanent: false, expires_on_day: 6 }))

    await click('Retire', katu)
    await confirm('Retire')
    expect((await katu.findByRole('alert')).textContent).toMatch(/ann@x.test/)
    await click('Remove Mining from Port')
    await saved(() => expect(table('city_tag_assignments').map((a) => a.city_id)).toEqual(['c1']))
  })

  it('adds, edits and retires tags', async () => {
    await open('World', 'Tags')
    await click('Add a tag')
    fill('Name', 'Flood')
    fill('Description', 'Wet')
    const supply = within(screen.getByRole('group', { name: 'Effect on supply' }))
    await click('Add', supply)
    fill('Item 1', 'tags:Food', supply)
    fill('Amount 1', '-0.5', supply)
    fireEvent.click(screen.getByLabelText('Can happen as a random event'))
    await click('Add tag')
    await saved(() => expect(table('city_tags')[1]).toMatchObject({ name: 'Flood', effects: { supply: { goods: {}, tags: { Food: -0.5 } }, demand: { goods: {}, tags: {} } }, can_be_event: true, can_be_permanent: false }))

    const mining = await card('Mining')
    await click('Edit tag', mining)
    fill('Amount 1', '0.4', mining)
    await click('Save tag', mining)
    await mining.findByText('Supply: Iron +0.4.')
    await click('Retire', mining)
    await confirm('Retire')
    await button('Bring back', mining)
    expect(table('city_tags')[0].active).toBe(false)
  })

  it('moves the edges of the map, and warns about hidden cities', async () => {
    await open('World', 'Map')
    expect((await screen.findByRole('alert')).textContent).toMatch(/Port$/)
    fill('Right edge (x)', '10')
    await click('Save map')
    await saved(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(table('map_config')[0]).toMatchObject({ x_min: -5, x_max: 10 })
  })
})

describe('Settings', () => {
  it('saves each setting', async () => {
    await open('Settings')
    fireEvent.change(await screen.findByLabelText('Chance per city, each day'), { target: { value: '0.5' } })
    await click('Save random events')
    fill('Normal stock of each item in a city of size 1', '900')
    await click('Save market size')
    fill("Multiply every ship's speed by", '2')
    await click('Save ship speed')
    fill('Most buys and sells in one trade', '4')
    await click('Save trade size')
    await saved(() => expect(Object.fromEntries(table('configurations').map((c) => [c.key, c.value]))).toEqual({ random_tag_chance: 0.5, normal_stock: 900, ship_speed_scalar: 2, max_trade_actions: 4 }))
  })

  it('changes the day length', async () => {
    fake.onRpc('set_day_length', ({ p_minutes }) => ({ data: Object.assign(table('game_clock')[0], { day_length_minutes: p_minutes }), error: null }))
    await open('Settings')
    const input = await screen.findByLabelText('Minutes in a game day')
    expect(input.value).toBe('60')
    fireEvent.change(input, { target: { value: '5' } })
    await click('Save day length')
    await screen.findByText('Saved')
    expect(table('game_clock')[0].day_length_minutes).toBe(5)
  })

  it('saves what new players get', async () => {
    await open('Settings')
    fireEvent.change(await screen.findByLabelText('Gold'), { target: { value: '250' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'Their factory makes one of' })).getByLabelText('Iron'))
    await click('Save new players')
    await saved(() => expect(table('configurations')[0]).toMatchObject({
      key: 'starting_player_state',
      value: { starting_gold: 250, first_ship: { speed: 1, cargo_capacity: 15 }, first_factory: { possible_outputs: ['Grain', 'Iron'], possible_inputs: [], output_quantity: 2 } },
    }))
  })
})

describe('The Exchange', () => {
  const granary = { name: 'Granary', price: 250, weight: 1, input_requirements: [{ item: 'Grain', quantity: 4 }], output_production: { item: 'Gold', quantity: 40 } }

  it('saves what the Exchange sells, and says what is wrong with it', async () => {
    await open('Settings')
    await screen.findByLabelText('Restock every (game days)')
    fill('Restock every (game days)', '3')
    fill('Buildings', JSON.stringify([granary]))
    await click('Save the Exchange')
    await saved(() => expect(table('configurations').find((c) => c.key === 'exchange')?.value).toMatchObject({
      refresh_days: 3, offers: 4, factories: [granary], ships: [{ name: 'Sloop' }, { name: 'Cutter' }, { name: 'Merchantman' }, { name: 'Clipper' }],
    }))

    fill('Ships', '[{')
    await click('Save the Exchange')
    await screen.findByText(/That isn't valid JSON/)
    fill('Ships', '[]')
    await click('Save the Exchange')
    await screen.findByText('ships must be a list of 1 to 100 templates')
  })
})

describe('Admins', () => {
  it('adds, promotes and removes admins', async () => {
    await open('Admins')
    expect((await card('boss@x.test')).queryByRole('button')).toBeNull()
    fill('Email of an existing player', 'ann@x.test')
    await click('Add admin')
    const ann = await card('ann@x.test')
    await click('Make super admin', ann)
    await confirm('Make super admin')
    await button('Make admin', ann)
    expect(table('admin_users')[1]).toMatchObject({ id: 'p1', role: 'super_admin' })
    await click('Remove admin', ann)
    await confirm('Remove admin')
    await saved(() => expect(table('admin_users')).toHaveLength(1))
  })
})

describe('Audit Log', () => {
  it('shows what admins did, newest first, and loads older entries', async () => {
    for (let i = 0; i < 51; i++) {
      table('admin_audit_log').push({ id: `e${i}`, admin_id: i === 0 ? 'gone-admin-id' : 'boss', action: 'UPDATE', entity_type: 'city_tag', entity_id: `tag-${i}`, details: { n: i }, timestamp: new Date(Date.UTC(2030, 0, 1, 0, i)).toISOString() })
    }
    await open('Audit Log')
    await screen.findByText('tag-50')
    expect(screen.getAllByText('boss@x.test')).toHaveLength(50)
    expect(screen.queryByText('tag-0')).toBeNull()

    await click('Load older')
    await screen.findByText('tag-0')
    expect(screen.getByText('Removed (gone-adm)')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull()

    // A change made in the panel appears after a refresh
    await click('Settings')
    await click('Audit Log')
    table('admin_audit_log').push({ id: 'new', admin_id: 'boss', action: 'CREATE', entity_type: 'item', entity_id: 'brand-new', details: null, timestamp: '2031-01-01T00:00:00Z' })
    await click('Refresh')
    await screen.findByText('brand-new')
  })
})
