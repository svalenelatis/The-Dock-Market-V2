const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { adjustPlayerGold, adjustPlayerItem, adjustShipItem, diffQuantities, roundGold } = require('./assets')
const { getSetting } = require('./settings')
const { getCurrentDay } = require('./clock')
const { travelDays } = require('./travel')
const { priceAt, fillOrder } = require('./pricing')
const { saveStock, getNormalStock } = require('./market')

const log = createChildLogger('trades')

/**
 * Sending ships and settling trades. Every trip is home -> city -> home.
 *
 * A trade is a row in `transactions`:
 *   PENDING -> EXECUTING -> COMPLETED or FAILED
 * Its actions are { action: [{ type: 'buy'|'sell', itemName, quantity }] }, or
 * [{ type: 'return' }] for the trip home.
 */

const UNKNOWN_FAILURE = 'Something went wrong while settling this trade.'
const INTERRUPTED = 'The game was interrupted while settling this trade.'

const total = (cargo) => Object.values(cargo).reduce((sum, quantity) => sum + quantity, 0)

// ============================================================
// SENDING A SHIP
// ============================================================

/**
 * @param {unknown} action - One buy or sell
 * @returns {string|null} What is wrong with it, or null
 */
function checkAction(action) {
  if (action?.type !== 'buy' && action?.type !== 'sell') return 'must be a buy or a sell'
  if (typeof action.itemName !== 'string' || action.itemName.trim() === '') return 'needs an item'
  if (!Number.isInteger(action.quantity) || action.quantity < 1) return 'needs a whole quantity of at least 1'
  return null
}

/**
 * Check that a ship can carry out a list of buys and sells, in order. Gold isn't
 * checked: on arrival the ship buys what the player can afford. Pure.
 * @param {object[]} actions
 * @param {object} p
 * @param {Record<string, number>} p.cargo - What the ship holds now
 * @param {number} p.capacity
 * @param {Record<string, { active: boolean }>} p.market - Items priced in the city. The ones that can be bought there are active.
 * @returns {string|null} Why it can't be done, or null
 */
function checkPlan(actions, { cargo, capacity, market }) {
  const hold = { ...cargo }
  for (const [i, { type, itemName, quantity }] of actions.entries()) {
    const held = hold[itemName] || 0
    if (!market[itemName]) return `Action ${i + 1}: ${itemName} isn't traded there`
    if (type === 'buy' && !market[itemName].active) return `Action ${i + 1}: ${itemName} isn't sold there`
    if (type === 'sell' && held < quantity) {
      return `Action ${i + 1}: not enough ${itemName} aboard (have ${held}, need ${quantity})`
    }
    if (type === 'buy' && total(hold) + quantity > capacity) {
      return `Action ${i + 1}: not enough cargo space (${total(hold)} of ${capacity} used, need ${quantity} more)`
    }
    hold[itemName] = type === 'buy' ? held + quantity : held - quantity
  }
  return null
}

/** The ship, home port and target city for a trip. The ship must be the player's. */
async function loadTrip(player, shipId, targetCityId) {
  if (!shipId) throw new UserError('shipId is required')
  if (!targetCityId) throw new UserError('targetCityId is required')
  const [scalar, shipRes, targetRes, homeRes] = await Promise.all([
    getSetting('ship_speed_scalar'),
    supabase.from('ships').select('id, speed, cargo_capacity, status').eq('id', shipId).eq('player_id', player.id).single(),
    supabase.from('cities').select('id, name, location, active').eq('id', targetCityId).single(),
    supabase.from('cities').select('id, location').eq('id', player.home_port_id).single(),
  ])
  const ship = unwrap(shipRes, 'Ship')
  const target = unwrap(targetRes, 'City')
  if (!target.active) throw new UserError(`${target.name} is no longer open for trade`)
  const home = unwrap(homeRes, 'Home port')
  return { ship, target, days: travelDays(home.location, target.location, ship.speed * scalar) }
}

/**
 * How long a trip takes, for the trade form.
 * @returns {Promise<{ days: number, arrivesOnDay: number }>}
 */
async function previewTrip(player, { shipId, targetCityId }) {
  const { days } = await loadTrip(player, shipId, targetCityId)
  return { days, arrivesOnDay: (await getCurrentDay()) + days }
}

/**
 * Send a docked ship to a city with a list of buys and sells.
 * @param {{ id: string, home_port_id: string }} player
 * @param {{ shipId: string, targetCityId: string, actions: object[] }} trade
 */
async function sendShip(player, { shipId, targetCityId, actions }) {
  if (!Array.isArray(actions) || actions.length === 0) throw new UserError('Add at least one buy or sell')
  const limit = await getSetting('max_trade_actions')
  if (actions.length > limit) throw new UserError(`A trade can have at most ${limit} actions`)
  for (const [i, action] of actions.entries()) {
    const problem = checkAction(action)
    if (problem) throw new UserError(`Action ${i + 1} ${problem}`)
  }

  const { ship, target, days } = await loadTrip(player, shipId, targetCityId)
  if (ship.status !== 'READY') throw new UserError('This ship is not docked')

  const { marketByCity, cargoByShip } = await loadMarketAndCargo([target.id], [ship.id])
  const cargo = cargoByShip[ship.id] || {}
  const problem = checkPlan(actions, { cargo, capacity: ship.cargo_capacity, market: marketByCity[target.id] || {} })
  if (problem) throw new UserError(problem)

  const types = new Set(actions.map((a) => a.type))
  const sent = unwrap(await supabase.rpc('dispatch_ship', {
    p_player_id: player.id,
    p_ship_id: ship.id,
    p_target_city_id: target.id,
    p_transaction_type: types.size === 2 ? 'TRANSFER' : types.has('buy') ? 'BUY' : 'SELL',
    p_actions: { action: actions.map(({ type, itemName, quantity }) => ({ type, itemName, quantity })) },
    p_travel_days: days,
    p_cargo: total(cargo),
  }).single(), 'Trade')
  return { transactionId: sent.transaction_id, travelDays: days, arrivesOnDay: sent.arrival_day }
}

// ============================================================
// SETTLING TRADES
// ============================================================

/**
 * Carry out a trade's actions in a city's market. Pure.
 *
 * Prices move with every unit, starting from the city's current ones. A ship buys as
 * many as the player can afford and the city has, and sells as many as it has.
 * Items that are retired, or that only another city sells, can be sold but not bought.
 *
 * @param {object[]} actions
 * @param {object} p
 * @param {number} p.gold
 * @param {Record<string, number>} p.cargo
 * @param {Record<string, { basePrice: number, level: number, normal: number, active: boolean }>} p.market
 * @returns {{ gold: number, cargo: Record<string, number>, levels: Record<string, number>, results: object[] }}
 *   `levels` is the new stock level of each item that was traded. In `results`, `price` is the average.
 * @throws {UserError} If an action is invalid. Nothing from the trade applies.
 */
function settle(actions, { gold, cargo, market }) {
  const hold = { ...cargo }
  const levels = {}
  let purse = gold

  const results = actions.map((action, i) => {
    const problem = checkAction(action)
    if (problem) throw new UserError(`Action ${i + 1} ${problem}`)
    const { type, itemName, quantity: requested } = action
    const listing = market[itemName]
    if (!listing) throw new UserError(`${itemName} isn't traded there.`)
    const now = { ...listing, level: levels[itemName] ?? listing.level }

    let wanted = requested
    if (type === 'sell') wanted = Math.min(requested, hold[itemName] || 0)
    else if (!listing.active) wanted = 0
    const { filled, total: value, level } = fillOrder(type, wanted, now, type === 'buy' ? purse : undefined)

    if (filled > 0) levels[itemName] = level
    purse = roundGold(type === 'buy' ? purse - value : purse + value)
    hold[itemName] = (hold[itemName] || 0) + (type === 'buy' ? filled : -filled)
    return { type, itemName, requested, filled, price: filled > 0 ? roundGold(value / filled) : priceAt(now), total: value }
  })

  return { gold: purse, cargo: hold, levels, results }
}

/**
 * Settle every trade that is due, unload returning ships, and free stuck ships.
 *
 * 1. Claim: due PENDING trades become EXECUTING in one statement. Only claimed
 *    trades are settled, so none can be settled twice.
 * 2. Settle and save: each trade is worked out in memory, then saved as amounts
 *    to add. Every write is checked.
 * 3. Send ships home, then free any ship left with no trade to bring it home.
 *
 * It only throws before anything is saved, so it can be tried again.
 * @param {number} day
 */
async function runTransactionProcessing(day) {
  const result = { processed: 0, failed: 0, shipsRecovered: 0, errors: [] }

  await failInterruptedTrades()
  const trades = await claimDueTrades(day)

  if (trades.length > 0) {
    const state = await loadStateOrRelease(trades)
    const goingHome = []
    const docked = new Set()

    for (const trade of trades) {
      const isReturn = Array.isArray(trade.actions?.action) && trade.actions.action.some((a) => a?.type === 'return')
      try {
        const results = isReturn ? await unloadShip(trade, state) : await settleTrade(trade, state)
        if (isReturn) docked.add(trade.ship_id)
        await finishTrade(trade, { status: 'COMPLETED', results }, result.errors)
        result.processed++
      } catch (err) {
        if (err instanceof UserError) {
          log.warn({ transactionId: trade.id, playerId: trade.player_id, shipId: trade.ship_id }, `Transaction failed: ${err.message}`)
        } else {
          // Some of it may be saved, so it is failed and never retried
          log.error({ transactionId: trade.id, playerId: trade.player_id, shipId: trade.ship_id, err }, `Failed applying transaction effects: ${err.message}`)
          result.errors.push(`Transaction ${trade.id}: ${err.message}`)
        }
        const reason = err instanceof UserError ? err.message : UNKNOWN_FAILURE
        await finishTrade(trade, { status: 'FAILED', failure_reason: reason }, result.errors)
        result.failed++
      }
      // A failed return is left to sweepStuckShips: its cargo stays aboard.
      if (!isReturn) goingHome.push(trade)
    }

    await dockShips([...docked], result.errors)
    await sendShipsHome(goingHome, state, day, result.errors)
  }

  result.shipsRecovered = await sweepStuckShips()
  return result
}

/**
 * Trades still EXECUTING were cut off by a crash. Game jobs never overlap, so
 * nothing else can be settling them. They are failed, because some of their
 * effects may be saved; sweepStuckShips then frees their ships.
 */
async function failInterruptedTrades() {
  const { data, error } = await supabase
    .from('transactions')
    .update({ status: 'FAILED', failure_reason: INTERRUPTED })
    .eq('status', 'EXECUTING')
    .select('id, player_id, ship_id')
  if (error) {
    log.error({ err: error }, 'Failed to recover stale EXECUTING transactions')
  } else if (data.length > 0) {
    log.error({ transactions: data }, `Marked ${data.length} transaction(s) left EXECUTING by an interrupted run as FAILED. Review these players.`)
  }
}

/** Free the ships of a run that was cut off, instead of leaving them until the next day. */
async function recoverInterruptedTrades() {
  await failInterruptedTrades()
  await sweepStuckShips()
}

/** Claim due trades, oldest first. */
async function claimDueTrades(day) {
  const claimed = unwrap(await supabase
    .from('transactions')
    .update({ status: 'EXECUTING' })
    .eq('status', 'PENDING')
    .lte('arrives_on_day', day)
    .select('*'), 'Due trades')
  return [...claimed].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
}

/** Load what the trades need. If that fails, nothing is saved yet, so release them for the next run. */
async function loadStateOrRelease(trades) {
  try {
    return await loadState(trades)
  } catch (err) {
    const ids = trades.map((t) => t.id)
    const { error } = await supabase.from('transactions').update({ status: 'PENDING' }).in('id', ids).eq('status', 'EXECUTING')
    if (error) log.error({ err: error, ids }, 'Failed to release claimed transactions; the next run will mark them FAILED')
    throw err
  }
}

async function loadState(trades) {
  const ids = (key) => [...new Set(trades.map((t) => t[key]))]
  const [scalar, playersRes, shipsRes, { marketByCity, cargoByShip }] = await Promise.all([
    getSetting('ship_speed_scalar'),
    supabase.from('players').select('id, gold, home_port_id').in('id', ids('player_id')),
    supabase.from('ships').select('id, speed').in('id', ids('ship_id')),
    loadMarketAndCargo(ids('target_city_id'), ids('ship_id')),
  ])
  return {
    scalar,
    players: Object.fromEntries(unwrap(playersRes, 'Players').map((p) => [p.id, { ...p, gold: Number(p.gold) }])),
    ships: Object.fromEntries(unwrap(shipsRes, 'Ships').map((s) => [s.id, s])),
    marketByCity,
    cargoByShip,
  }
}

async function loadMarketAndCargo(cityIds, shipIds) {
  const [normal, pricesRes, cargoRes] = await Promise.all([
    getNormalStock(cityIds),
    supabase.from('price_sheets').select('city_id, item_id, stock_level, items!inner(name, active, only_sold_in, base_price)').in('city_id', cityIds),
    supabase.from('ship_inventories').select('ship_id, item_name, quantity').in('ship_id', shipIds),
  ])
  const marketByCity = {} // cityId -> item -> { itemId, active, basePrice, level, normal }
  for (const { city_id, item_id, stock_level, items } of unwrap(pricesRes, 'Prices')) {
    (marketByCity[city_id] ||= {})[items.name] = {
      itemId: item_id, active: items.active && (!items.only_sold_in || items.only_sold_in === city_id), basePrice: Number(items.base_price), level: Number(stock_level), normal: normal[city_id],
    }
  }
  const cargoByShip = {} // shipId -> item -> quantity
  for (const { ship_id, item_name, quantity } of unwrap(cargoRes, 'Cargo')) {
    (cargoByShip[ship_id] ||= {})[item_name] = quantity
  }
  return { marketByCity, cargoByShip }
}

/**
 * Settle one trade and save the city's stock, the gold and the cargo. Later trades see
 * the new state. Stock goes first: if that fails, the player has lost nothing.
 */
async function settleTrade(trade, state) {
  const actions = trade.actions?.action
  if (!Array.isArray(actions) || actions.length === 0) throw new UserError('This trade has no actions.')
  const player = state.players[trade.player_id]
  const before = state.cargoByShip[trade.ship_id] || {}
  const market = state.marketByCity[trade.target_city_id] || {}
  const after = settle(actions, { gold: player.gold, cargo: before, market })

  const traded = Object.entries(after.levels)
  await saveStock(traded.map(([name, level]) => ({ city_id: trade.target_city_id, item_id: market[name].itemId, basePrice: market[name].basePrice, level })))
  for (const [name, level] of traded) market[name].level = level

  const goldChange = roundGold(after.gold - player.gold)
  if (goldChange !== 0) await adjustPlayerGold(trade.player_id, goldChange)
  player.gold = after.gold
  for (const [item, change] of Object.entries(diffQuantities(before, after.cargo))) {
    await adjustShipItem(trade.ship_id, item, change)
  }
  state.cargoByShip[trade.ship_id] = after.cargo
  return after.results
}

/** Move all of a returning ship's cargo into the player's inventory. */
async function unloadShip(trade, state) {
  const cargo = Object.entries(state.cargoByShip[trade.ship_id] || {}).filter(([, quantity]) => quantity > 0)
  state.cargoByShip[trade.ship_id] = {} // a second return trip for this ship finds nothing
  for (const [item, quantity] of cargo) {
    await adjustPlayerItem(trade.player_id, item, quantity)
    await adjustShipItem(trade.ship_id, item, -quantity)
  }
  return cargo.map(([itemName, filled]) => ({ type: 'unload', itemName, filled }))
}

/** Record how a claimed trade ended. If this fails, the next run marks it FAILED. */
async function finishTrade(trade, outcome, errors) {
  const { error } = await supabase.from('transactions').update(outcome).eq('id', trade.id).eq('status', 'EXECUTING')
  if (!error) return
  log.error({ transactionId: trade.id, outcome, err: error }, `Failed to mark transaction ${outcome.status}`)
  errors.push(`Mark ${trade.id} ${outcome.status}: ${error.message}`)
}

async function dockShips(shipIds, errors) {
  if (shipIds.length === 0) return
  const { error } = await supabase.from('ships').update({ status: 'READY' }).in('id', shipIds)
  if (!error) return
  log.error({ shipIds, err: error }, 'Failed to set returned ships READY')
  errors.push(`Set ships READY: ${error.message}`)
}

/**
 * Start the trip home for each ship. If one can't be created, sweepStuckShips
 * sets that ship READY with its cargo aboard.
 */
async function sendShipsHome(trades, { players, ships, scalar }, day, errors) {
  if (trades.length === 0) return
  try {
    const cityIds = [...new Set(trades.flatMap((t) => [t.target_city_id, players[t.player_id]?.home_port_id]).filter(Boolean))]
    const cities = unwrap(await supabase.from('cities').select('id, location').in('id', cityIds), 'Cities')
    const locations = Object.fromEntries(cities.map((c) => [c.id, c.location]))

    const trips = new Map() // one per ship
    for (const trade of trades) {
      const homeId = players[trade.player_id]?.home_port_id
      const ship = ships[trade.ship_id]
      if (!ship || !locations[homeId] || !locations[trade.target_city_id]) {
        log.warn({ transactionId: trade.id, shipId: trade.ship_id }, 'Could not build a return trip: ship or city location missing')
        continue
      }
      const days = travelDays(locations[trade.target_city_id], locations[homeId], ship.speed * scalar)
      trips.set(trade.ship_id, {
        player_id: trade.player_id,
        ship_id: trade.ship_id,
        transaction_type: 'TRANSFER',
        actions: { action: [{ type: 'return' }] },
        target_city_id: homeId,
        arrives_on_day: day + days,
        status: 'PENDING',
      })
    }
    if (trips.size === 0) return

    unwrap(await supabase.from('transactions').insert([...trips.values()]), 'Return trips')
    unwrap(await supabase.from('ships').update({ status: 'RETURNING' }).in('id', [...trips.keys()]), 'Ships')
  } catch (err) {
    log.error({ err }, `Failed to send ships home: ${err.message}`)
    errors.push(`Send ships home: ${err.message}`)
  }
}

/**
 * Safety net: a ship that isn't READY and has no active trade would never come
 * home. Set it READY with its cargo aboard, for the player to unload.
 * @returns {Promise<number>} Ships freed
 */
async function sweepStuckShips() {
  try {
    const away = unwrap(await supabase.from('ships').select('id, player_id, status').neq('status', 'READY'), 'Ships')
    if (away.length === 0) return 0

    const active = unwrap(await supabase
      .from('transactions')
      .select('ship_id')
      .in('status', ['PENDING', 'EXECUTING'])
      .in('ship_id', away.map((s) => s.id)), 'Active trades')
    const busy = new Set(active.map((t) => t.ship_id))
    const stuck = away.filter((s) => !busy.has(s.id))
    if (stuck.length === 0) return 0

    unwrap(await supabase.from('ships').update({ status: 'READY' }).in('id', stuck.map((s) => s.id)), 'Ships')
    log.warn({ ships: stuck }, `Stuck ship reset: ${stuck.length} ship(s) had no transaction to bring them home and were set READY`)
    return stuck.length
  } catch (err) {
    log.error({ operation: 'sweepStuckShips', err }, 'Failed to free stuck ships')
    return 0
  }
}

module.exports = { checkPlan, settle, previewTrip, sendShip, runTransactionProcessing, recoverInterruptedTrades }
