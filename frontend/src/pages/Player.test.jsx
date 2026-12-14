import { createRequire } from 'module'
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within, cleanup, configure } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'

// These use the pages the way a player does. The pages read the same in-memory
// database that the real backend routes write to, so they fail if a page doesn't
// refresh after something changes. They need `npm install` in backend/ too.

const browser = vi.hoisted(() => ({ from: null, session: null, authChanged: null }))
vi.mock('../lib/supabase', () => ({
  default: {
    from: (...args) => browser.from(...args),
    auth: {
      getSession: async () => ({ data: { session: browser.session } }),
      onAuthStateChange: (callback) => {
        browser.authChanged = callback
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
      signOut: async () => {
        browser.authChanged('SIGNED_OUT', null)
        return { error: null }
      },
    },
  },
}))

// Real requests, which are slow while the other test files are starting
configure({ asyncUtilTimeout: 5000 })
vi.setConfig({ testTimeout: 30000 })

const require = createRequire(import.meta.url)
const newSession = (id) => ({ access_token: id, user: { id, email: `${id}@x.test` } })
let server, fake, routes, future, providerFuture, AuthProvider, createQueryClient

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent'
  server = await require('../../../backend/test-utils/testServer.js').startTestServer()
  vi.stubEnv('VITE_API_URL', server.url)
  ;({ routes, future, providerFuture } = await import('../router'))
  ;({ AuthProvider } = await import('../contexts/AuthContext'))
  ;({ createQueryClient } = await import('../lib/queryClient'))
}, 60000)
afterAll(() => server.close())
afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
})

beforeEach(() => {
  sessionStorage.clear()
  browser.session = newSession('p1')
  const price = (city_id, name, value, active = true) => ({ id: `${city_id}-${name}`, city_id, item_id: name, price: value, stock_level: 1, items: { name, active, base_price: value, tags: [] } })
  fake = server.useDatabase({
    admin_users: [{ id: 'boss', email: 'boss@x.test', role: 'admin' }],
    admin_audit_log: [],
    players: [{ id: 'p1', email: 'p1@x.test', gold: 100, home_port_id: 'c1', home_port: { name: 'Katu' }, onboarding_complete: true, archived: false }],
    player_inventories: [{ id: 'pi', player_id: 'p1', item_name: 'Grain', quantity: 20 }],
    ships: [{ id: 's1', player_id: 'p1', name: 'Gull', speed: 1, cargo_capacity: 15, status: 'READY' }],
    ship_inventories: [],
    factories: [],
    transactions: [],
    items: [{ id: 'Grain', name: 'Grain', base_price: 10, tags: [], active: true }, { id: 'Iron', name: 'Iron', base_price: 30, tags: [], active: true }],
    cities: [{ id: 'c1', name: 'Katu', size: 1e9, volatility: 0, location: { x: 0, y: 0 }, active: true }, { id: 'c2', name: 'Port', size: 1e9, volatility: 0, location: { x: 1, y: 0 }, active: true }],
    city_tags: [],
    city_tag_assignments: [],
    price_sheets: [price('c2', 'Grain', 12), price('c2', 'Iron', 30), price('c2', 'Coal', 5, false), price('c2', 'Pearls', 90)],
    map_config: [],
    configurations: [{ key: 'starting_player_state', value: {
      starting_gold: 250, first_ship: { speed: 2, cargo_capacity: 40 },
      first_factory: { possible_outputs: ['Iron'], possible_inputs: [], output_quantity: 3 },
    } }, { key: 'random_tag_chance', value: 0 }],
    game_clock: [{ current_day: 4, day_length_minutes: 60, next_day_at: '2999-01-01T00:00:00Z', seconds_left: null }],
  })
  table('price_sheets')[3].items.only_sold_in = 'c1'
  browser.from = (table) => fake.client.from(table)

  // Simple versions of the database functions. The real ones are tested in backend/test-utils/database.test.js.
  fake.onRpc('complete_onboarding', ({ p_player_id, p_gold, p_ship, p_factory }) => {
    const ship = { id: 'new-ship', player_id: p_player_id, status: 'READY', ...p_ship }
    const factory = { id: 'new-factory', player_id: p_player_id, active: true, ...p_factory }
    Object.assign(table('players')[0], { gold: p_gold, onboarding_complete: true })
    table('ships').push(ship)
    table('factories').push(factory)
    return { data: { ship, factory }, error: null }
  })
  fake.onRpc('transfer_item', async ({ p_player_id, p_item_name, p_quantity, p_from_ship, p_to_ship }) => {
    for (const [ship, change] of [[p_from_ship, -p_quantity], [p_to_ship, p_quantity]]) {
      if (ship) await fake.client.rpc('adjust_ship_item', { p_ship_id: ship, p_item_name, p_delta: change })
      else await fake.client.rpc('adjust_player_item', { p_player_id, p_item_name, p_delta: change })
    }
    for (const row of table('ship_inventories')) row.ships = { player_id: 'p1' }
    return { data: null, error: null }
  })
  fake.onRpc('dispatch_ship', ({ p_player_id, p_ship_id, p_target_city_id, p_actions, p_travel_days }) => {
    const day = table('game_clock')[0].current_day + p_travel_days
    table('ships').find((s) => s.id === p_ship_id).status = 'TRAVELING'
    table('transactions').push({
      id: 'tx1', created_at: '2020-01-01', player_id: p_player_id, ship_id: p_ship_id, target_city_id: p_target_city_id,
      actions: p_actions, arrives_on_day: day, status: 'PENDING', ships: { name: 'Gull' }, cities: { name: 'Port' },
    })
    return { data: { transaction_id: 'tx1', arrival_day: day }, error: null }
  })
})

const table = (name) => fake.tables()[name]
const button = (name, where = screen) => where.findByRole('button', { name })
const click = async (name, where) => fireEvent.click(await button(name, where))
const choose = async (label, value, where = screen) => fireEvent.change(await where.findByLabelText(label), { target: { value } })
const go = async (name) => fireEvent.click(await screen.findByRole('link', { name }))
const region = async (name) => within(await screen.findByRole('region', { name }))
const card = (item, where) => where.findByRole('button', { name: new RegExp(`^${item}`) })

let router
async function open(path) {
  router = createMemoryRouter(routes, { initialEntries: [path], future })
  await act(async () => {
    render(
      <QueryClientProvider client={createQueryClient({ retry: false })}>
        <AuthProvider><RouterProvider router={router} future={providerFuture} /></AuthProvider>
      </QueryClientProvider>
    )
  })
}

/** Leave the browser tab and come back, as Supabase and the query cache see it. */
async function switchTabs() {
  await act(async () => {
    focusManager.setFocused(false)
    browser.authChanged('SIGNED_IN', newSession('p1'))
    focusManager.setFocused(true)
  })
}

/** An admin starts the next day, somewhere else. */
async function runDay() {
  const res = await fetch(`${server.url}/api/admin/clock/run-day`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer boss' },
    body: JSON.stringify({ day: table('game_clock')[0].current_day }),
  })
  expect(res.status).toBe(200)
}

describe('who can open what', () => {
  it('sends signed-out visitors to sign in', async () => {
    browser.session = null
    await open('/onboarding')
    await waitFor(() => expect(router.state.location.pathname).toBe('/auth'))
  })

  it('shows the password on request, and makes signing up look different', async () => {
    browser.session = null
    await open('/auth')
    const password = await screen.findByLabelText('Password')
    expect(password.type).toBe('password')
    await click('Show password')
    expect(password.type).toBe('text')
    await click('Hide password')
    expect(password.type).toBe('password')

    const page = (await screen.findByRole('heading', { name: 'Sign In' })).closest('.min-h-screen')
    expect(page.className).toContain('bg-gray-100')
    await click('Sign Up')
    await screen.findByRole('heading', { name: 'Create Account' })
    expect(page.className).toContain('bg-slate-600')
  })

  it('sends players who have started away from onboarding', async () => {
    await open('/onboarding')
    await screen.findByText('100 Gold')
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('gives an account with no player a new one, such as after an admin deleted it', async () => {
    fake.onRpc('create_player', ({ p_user_id }) => {
      table('players').push({ id: p_user_id, email: 'n@x.test', gold: 100, home_port_id: 'c1', home_port: { name: 'Katu' }, onboarding_complete: false, archived: false })
      return { data: p_user_id, error: null }
    })
    browser.session = newSession('nobody')
    await open('/dashboard')
    await waitFor(() => expect(router.state.location.pathname).toBe('/onboarding'))
    expect(fake.rpcCalls.filter((c) => c.fn === 'create_player')).toHaveLength(1)
  })

  it('explains an account that cannot get a player, and lets them sign out', async () => {
    fake.onRpc('create_player', () => ({ data: null, error: { code: 'GM400', message: 'Confirm your email address first' } }))
    browser.session = newSession('nobody')
    await open('/dashboard')
    await screen.findByText('No player on this account')
    expect((await screen.findByRole('alert')).textContent).toBe('Confirm your email address first')
    await click('Sign out')
    await waitFor(() => expect(router.state.location.pathname).toBe('/auth'))
  })

  it('tells archived players why they cannot do anything', async () => {
    table('players')[0].archived = true
    await open('/dashboard')
    await screen.findByText(/This account is archived/)
    await screen.findByText('100 Gold')
  })

  it('has a page for addresses that do not exist', async () => {
    await open('/nowhere')
    await screen.findByText('Page not found')
  })

  it('has a page for crashes', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    table('factories').push({ id: 'bad', player_id: 'p1', factory_type: { not: 'text' }, input_requirements: [], output_production: {} })
    await open('/factories')
    await screen.findByText('Something went wrong')
    quiet.mockRestore()
  })

  it('offers to try again when a page cannot load', async () => {
    const { from } = browser
    browser.from = (name) => (name === 'price_sheets' ? { select: async () => ({ data: null, error: { message: 'offline' } }) } : from(name))
    await open('/market')
    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    browser.from = from
    await click('Try again')
    await click('Port')
    expect((await screen.findByRole('dialog', { hidden: true })).textContent).toContain('30 gold')
  })
})

describe('playing', () => {
  it('starts a new player with what they were really given', async () => {
    Object.assign(table('players')[0], { onboarding_complete: false, gold: 0 })
    table('ships').length = 0
    await open('/dashboard')
    await screen.findByText(/40 cargo space and speed 2, docked at Katu/)
    expect(router.state.location.pathname).toBe('/onboarding')

    await choose('Ship Name', '  Tern ')
    await click('Christen Your Ship')
    await screen.findByText('Iron Factory')
    expect(screen.getByText('250 gold')).not.toBeNull()
    expect(screen.getByText(/makes 3 Iron a day/)).not.toBeNull()

    await switchTabs() // must not skip the welcome page
    await click('Enter Dock Market')
    await screen.findByText('250 Gold')
    expect(screen.getByText('Tern')).not.toBeNull()
  })

  it('loads, trades and comes home without reloading the page', async () => {
    await open('/inventories')
    const mine = await region('Personal Inventory')
    fireEvent.click(await card('Grain', mine))
    const dialog = within(await screen.findByRole('dialog'))
    await choose('Move to', 's1', dialog)
    await choose('Quantity', '16', dialog)
    expect(dialog.getByRole('alert').textContent).toBe('Only 15 will fit there')
    expect((await button('Move', dialog)).disabled).toBe(true)
    await choose('Quantity', '10', dialog)
    await click('Move', dialog)
    const gull = await region('Gull')
    await gull.findByText('10 / 15')
    await waitFor(() => expect(table('ship_inventories')).toMatchObject([{ item_name: 'Grain', quantity: 10 }]))

    await go('Transactions')
    await click('+ New Transaction')
    await choose('Ship', 's1')
    await choose('Destination City', 'c2')
    await screen.findByText(/1 day each way · arrives Day 5/)
    expect(screen.queryByLabelText('Item')).toBeNull()
    await click('+ Add Action')
    await choose('Item', 'Iron')
    await click('Cancel')
    expect(screen.queryByLabelText('Item')).toBeNull()
    await click('+ Add Action')
    await choose('Buy or sell', 'sell')
    await choose('Item', 'Grain')
    await choose('Quantity', '10')
    await click('Submit Action')
    expect(screen.queryByLabelText('Item')).toBeNull()
    await click('+ Add Action')
    expect([...screen.getByLabelText('Item').options].map((o) => o.value)).toEqual(['', 'Grain', 'Iron']) // Coal is retired, and only Katu sells Pearls
    await choose('Item', 'Iron')
    await choose('Quantity', '8')
    await click('Submit Action')
    await screen.findByText(/can't afford all of this/) // 100 + 120 gold buys 7
    await click('Send Gull')
    const atSea = await region('At sea (1)')
    await atSea.findByText('Sell 10 Grain')
    atSea.getByText('On the way')

    // The ship can't be sent again
    await click('+ New Transaction')
    await screen.findByText(/All your ships are at sea/)
    await click('Close')

    await runDay()
    await switchTabs()
    const history = await region('History')
    await history.findByText(/^Sold 10 Grain at/)
    history.getByText(/^Bought \d of 8 Iron at/)
    await (await region('At sea (1)')).findByText('Heading home')
    await within(screen.getByRole('banner')).findByText('Day 5')

    const bought = table('ship_inventories').find((r) => r.item_name === 'Iron').quantity
    await runDay()
    await switchTabs()
    await history.findByText(`Unloaded ${bought} Iron`)
    await screen.findByText('At sea (0)')
    await go('Dashboard')
    await screen.findByText('Iron')
    expect(screen.getByText('Docked')).not.toBeNull()
  })

  it('shows new prices when the day changes', async () => {
    await open('/market')
    await click('Port')
    const prices = within(await screen.findByRole('dialog', { hidden: true }))
    prices.getByText('30 gold')
    expect(prices.getAllByText('(not sold here)')).toHaveLength(2)
    table('price_sheets')[1].stock_level = 0.5 // so it has somewhere to go
    await runDay()
    await switchTabs()
    await waitFor(() => expect(prices.queryByText('30 gold')).toBeNull())
  })

  it('starts a trip from the map, with the city and the only ship in port chosen', async () => {
    const send = async () => {
      await click('Port')
      const dialog = within(await screen.findByRole('dialog', { hidden: true }))
      return dialog.findByRole('button', { name: 'Send a ship here', hidden: true })
    }
    await open('/market')
    fireEvent.click(await send())
    await waitFor(() => expect(router.state.location.pathname).toBe('/transactions'))
    expect((await screen.findByLabelText('Destination City')).value).toBe('c2')
    expect(screen.getByLabelText('Ship').value).toBe('s1')
    cleanup()

    table('ships')[0].status = 'TRAVELING'
    await open('/market')
    const button = await send()
    await waitFor(() => expect(button.disabled).toBe(true))
    expect(screen.getByText('All your ships are at sea')).not.toBeNull()
    cleanup()

    browser.session = null // visitors see prices only
    await open('/market')
    await click('Port')
    await screen.findByRole('dialog', { hidden: true })
    expect(screen.queryByRole('button', { name: 'Send a ship here', hidden: true })).toBeNull()
  })

  it('shows what an admin gave the player when they open another page', async () => {
    await open('/dashboard')
    await screen.findByText('x20')
    table('player_inventories')[0].quantity = 23
    await go('Inventories')
    await screen.findByText('x23')
  })

  it('keeps an open form when the browser tab is switched or the day changes', async () => {
    await open('/transactions')
    await click('+ New Transaction')
    await choose('Ship', 's1')
    await choose('Destination City', 'c2')
    await click('+ Add Action')
    await choose('Item', 'Iron')
    await choose('Quantity', '3')
    await switchTabs()
    await runDay()
    await switchTabs()
    await within(screen.getByRole('banner')).findByText('Day 5')
    expect(screen.getByLabelText('Item').value).toBe('Iron')
    expect(screen.getByLabelText('Quantity').value).toBe('3')
  })

  it('keeps a trade that is being written while looking at other pages', async () => {
    await open('/transactions')
    await click('+ New Transaction')
    await choose('Ship', 's1')
    await choose('Destination City', 'c2')
    await click('+ Add Action')
    await choose('Item', 'Iron')
    await click('Submit Action')
    await go('Market')
    await go('Transactions')
    await button('Remove action 1')
    expect(screen.getAllByText('Iron x1')).toHaveLength(2) // in the list, and in the hold
  })
})

describe('the Exchange', () => {
  const offer = (slot, kind, name, price, spec) =>
    ({ id: `o${slot}`, player_id: 'p1', stocked_day: 1, slot, kind, name, price, spec, rerolled: false, sold_on_day: null })

  beforeEach(() => {
    table('players')[0].gold = 200
    table('configurations').push({ key: 'exchange', value: {
      refresh_days: 6, offers: 3, reroll_cost: 20, price_growth: 0,
      ships: [{ name: 'Cutter', price: 10, weight: 1, speed: 2, cargo_capacity: 9 }],
      factories: [{ name: 'Granary', price: 5, weight: 1, input_requirements: [{ item: 'Grain', quantity: 4 }], output_production: { item: 'Gold', quantity: 40 } }],
    } })
    fake.tables().exchange_offers = [
      offer(0, 'ship', 'Sloop', 60, { speed: 1, cargo_capacity: 20 }),
      offer(1, 'factory', 'Mill', 30, { input_requirements: [{ item: 'Grain', quantity: 4 }], output_production: { item: 'Flour', quantity: 5 } }),
      offer(2, 'ship', 'Galleon', 500, { speed: 1, cargo_capacity: 60 }),
    ]
    // Simple versions of the database functions. The real ones are tested in backend/test-utils/database.test.js.
    fake.onRpc('buy_exchange_offer', ({ p_player_id, p_offer_id, p_day, p_ship_name }) => {
      const bought = table('exchange_offers').find((o) => o.id === p_offer_id)
      const player = table('players')[0]
      player.gold -= bought.price
      bought.sold_on_day = p_day
      const asset = bought.kind === 'ship'
        ? { id: `ship-${bought.id}`, player_id: p_player_id, name: p_ship_name, status: 'READY', ...bought.spec }
        : { id: `factory-${bought.id}`, player_id: p_player_id, factory_type: bought.name, active: true, ...bought.spec }
      table(bought.kind === 'ship' ? 'ships' : 'factories').push(asset)
      return { data: { kind: bought.kind, price: bought.price, gold: player.gold, asset }, error: null }
    })
    fake.onRpc('reroll_exchange', ({ p_cost, p_offers }) => {
      table('players')[0].gold -= p_cost
      fake.tables().exchange_offers = table('exchange_offers').map((o) => (o.sold_on_day != null ? o
        : { ...o, ...p_offers.find((n) => n.slot === o.slot), id: `new-${o.slot}`, rerolled: true }))
      return { data: table('exchange_offers'), error: null }
    })
  })

  it('sells buildings and named ships, shows them sold, and rerolls the rest once', async () => {
    await open('/exchange')
    await screen.findByText(/New stock arrives on day 7/)
    const galleon = await region('Galleon')
    expect(galleon.getByRole('button', { name: 'Buy for 500 gold' }).disabled).toBe(true)
    galleon.getByText('You need more gold.')

    await click('Buy for 30 gold', await region('Mill'))
    await click('Buy')
    await (await region('Mill')).findByText('Sold')
    await screen.findByText('170 Gold')
    expect(table('factories')).toMatchObject([{ factory_type: 'Mill', output_production: { item: 'Flour', quantity: 5 } }])

    const sloop = await region('Sloop')
    fireEvent.change(sloop.getByLabelText('Name your ship'), { target: { value: ' Swift ' } })
    await click('Buy for 60 gold', sloop)
    await (await region('Sloop')).findByText('Sold')
    await screen.findByText('110 Gold')
    expect(table('ships').map((s) => s.name)).toEqual(['Gull', 'Swift'])

    await click('Reroll for 20 gold')
    await click('Reroll')
    await screen.findByText('You have rerolled this stock.')
    await screen.findByText('90 Gold')
    expect(screen.queryByRole('region', { name: 'Galleon' })).toBeNull()
    expect((await button('Reroll for 20 gold')).disabled).toBe(true)
    // What was bought stays
    await region('Sloop')
    await region('Mill')
  })

  it('shows why a purchase failed', async () => {
    fake.onRpc('buy_exchange_offer', () => ({ data: null, error: { code: 'GM400', message: 'That offer has expired: the Exchange has restocked' } }))
    await open('/exchange')
    await click('Buy for 30 gold', await region('Mill'))
    await click('Buy')
    expect((await screen.findByRole('alert')).textContent).toBe('That offer has expired: the Exchange has restocked')
  })
})

describe('moving cargo', () => {
  const data = () => ({ dataTransfer: { setData: () => {} } })
  async function drag(item, from, to) {
    fireEvent.dragStart(await card(item, await region(from)), data())
    const target = await screen.findByRole('region', { name: to })
    fireEvent.dragEnter(target, data())
    fireEvent.drop(target, data())
  }

  it('moves as much as fits when dragged, and one move at a time', async () => {
    let finish
    const transfer = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    fake.onRpc('transfer_item', transfer)
    await open('/inventories')
    await drag('Grain', 'Personal Inventory', 'Gull')
    const gull = await region('Gull')
    await gull.findByText('15 / 15') // shown before the backend answers
    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(1))
    expect(transfer.mock.calls[0][0]).toMatchObject({ p_item_name: 'Grain', p_quantity: 15, p_from_ship: null, p_to_ship: 's1' })

    await drag('Grain', 'Gull', 'Personal Inventory')
    fireEvent.click(await card('Grain', gull))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(transfer).toHaveBeenCalledTimes(1)

    finish({ data: null, error: { code: 'GM400', message: 'Gull must be docked to move cargo' } })
    expect((await screen.findByRole('alert')).textContent).toContain('Gull must be docked')
    await gull.findByText('0 / 15') // put back
    await (await region('Personal Inventory')).findByText('x20')
  })

  it('does not load ships at sea, and says why there is nowhere to move to', async () => {
    table('ships')[0].status = 'RETURNING'
    await open('/inventories')
    await (await region('Gull')).findByText('Heading home')
    await drag('Grain', 'Personal Inventory', 'Gull')
    fireEvent.click(await card('Grain', await region('Personal Inventory')))
    await screen.findByText(/All your ships are at sea/)
    expect(fake.rpcCalls).toEqual([])
  })
})
