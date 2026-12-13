const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { buildAuditRecord } = require('../../utils/audit')
const supabase = require('../../lib/supabase')
const { createChildLogger } = require('../../lib/logger')
const { runExclusive } = require('../../lib/jobLock')
const { normalizeJsonb } = require('../../utils/validators')
const {
  localDateString,
  validateAction,
  diffQuantities,
  normalizeInputRequirements,
  roundGold,
} = require('../../utils/game-helpers')

const log = createChildLogger('daily-update')

const router = Router()

router.use(adminAuth)

// All endpoints run through runExclusive so a manual run can never overlap a
// cron run (or another manual run). See lib/jobLock.js.

// ============================================================
// POST /api/admin/daily-update
// Orchestrator — runs all three steps in sequence
// ============================================================
router.post('/', async (req, res) => {
  const startTime = Date.now()
  const results = { market: null, transactions: null, factories: null, errors: [] }

  await runExclusive('manual:daily-update', async () => {
    try {
      results.market = await runMarketUpdate()
    } catch (err) {
      log.error({ operation: 'runMarketUpdate', err }, `Market update failed: ${err.message}`)
      results.errors.push(`Market update failed: ${err.message}`)
    }

    try {
      results.transactions = await runTransactionProcessing()
    } catch (err) {
      log.error({ operation: 'runTransactionProcessing', err }, `Transaction processing failed: ${err.message}`)
      results.errors.push(`Transaction processing failed: ${err.message}`)
    }

    try {
      results.factories = await runFactoryProcessing()
    } catch (err) {
      log.error({ operation: 'runFactoryProcessing', err }, `Factory processing failed: ${err.message}`)
      results.errors.push(`Factory processing failed: ${err.message}`)
    }
  })

  // Surface per-item write errors from the steps that completed
  for (const step of ['transactions', 'factories']) {
    for (const msg of results[step]?.errors || []) results.errors.push(`${step}: ${msg}`)
  }

  const elapsed = Date.now() - startTime

  // Audit log
  try {
    const auditRecord = buildAuditRecord(req.userId, 'CREATE', 'daily_update', 'manual', {
      elapsed_ms: elapsed,
      results,
    })
    await supabase.from('admin_audit_log').insert(auditRecord)
  } catch { /* non-critical */ }

  if (results.errors.length > 0) {
    log.warn({ operation: 'runDailyUpdate', elapsed_ms: elapsed, errorCount: results.errors.length }, 'Daily update completed with errors')
  } else {
    log.info({ operation: 'runDailyUpdate', elapsed_ms: elapsed, market: results.market, transactions: results.transactions, factories: results.factories }, 'Daily update completed successfully')
  }

  return res.status(results.errors.length === 0 ? 200 : 207).json({
    success: results.errors.length === 0,
    elapsed_ms: elapsed,
    ...results,
  })
})

// ============================================================
// POST /api/admin/daily-update/market
// Batch market price update
// ============================================================
router.post('/market', async (req, res) => {
  try {
    const result = await runExclusive('manual:market', runMarketUpdate)
    log.info({ operation: 'runMarketUpdate', itemsUpdated: result.itemsUpdated, tagsRemoved: result.tagsRemoved, tagsAdded: result.tagsAdded }, 'Market update completed')
    return res.status(200).json(result)
  } catch (err) {
    log.error({ operation: 'runMarketUpdate', err }, `Market update failed: ${err.message}`)
    return res.status(500).json({ error: err.message })
  }
})

// ============================================================
// POST /api/admin/daily-update/transactions
// Batch transaction processing
// ============================================================
router.post('/transactions', async (req, res) => {
  try {
    const result = await runExclusive('manual:transactions', runTransactionProcessing)
    log.info({ operation: 'runTransactionProcessing', processed: result.processed, failed: result.failed }, 'Transaction processing completed')
    return res.status(200).json(result)
  } catch (err) {
    log.error({ operation: 'runTransactionProcessing', err }, `Transaction processing failed: ${err.message}`)
    return res.status(500).json({ error: err.message })
  }
})

// ============================================================
// POST /api/admin/daily-update/factories
// Batch factory processing
// ============================================================
router.post('/factories', async (req, res) => {
  try {
    const result = await runExclusive('manual:factories', runFactoryProcessing)
    log.info({ operation: 'runFactoryProcessing', processed: result.processed }, 'Factory processing completed')
    return res.status(200).json(result)
  } catch (err) {
    log.error({ operation: 'runFactoryProcessing', err }, `Factory processing failed: ${err.message}`)
    return res.status(500).json({ error: err.message })
  }
})

// NOTE: the run* functions below are NOT locked themselves. Callers (the
// endpoints above and lib/scheduler.js) must wrap them in runExclusive.
module.exports = router
module.exports.runMarketUpdate = runMarketUpdate
module.exports.runTransactionProcessing = runTransactionProcessing
module.exports.runFactoryProcessing = runFactoryProcessing
module.exports.sweepStuckShips = sweepStuckShips


// ============================================================
// SHARED WRITE HELPERS
// ============================================================

/**
 * Call a Postgres function (migration 017) and throw on error.
 * adjust_* functions apply deltas atomically, so concurrent writers
 * (e.g. a player's inventory transfer) are never overwritten.
 */
async function rpcOrThrow(fn, args) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(`${fn} failed: ${error.message}`)
  return data
}

function adjustPlayerGold(playerId, delta) {
  return rpcOrThrow('adjust_player_gold', { p_player_id: playerId, p_delta: roundGold(delta) })
}

function adjustPlayerItem(playerId, itemName, delta) {
  return rpcOrThrow('adjust_player_item', { p_player_id: playerId, p_item_name: itemName, p_delta: delta })
}

function adjustShipItem(shipId, itemName, delta) {
  return rpcOrThrow('adjust_ship_item', { p_ship_id: shipId, p_item_name: itemName, p_delta: delta })
}


// ============================================================
// MARKET UPDATE — batched
// ============================================================

// Market tuning constants
const PRICE_MULTIPLIER_BASE = 0.2
const PRICE_MULTIPLIER_SCALE = 0.9
const DAILY_MOMENTUM = 0.3
const INTEGRAL_CONTRIBUTION = 0.2
const INTEGRAL_DECAY = 0.9
const JITTER_INTENSITY = 0.1
const MIN_PRICE = 0.01
const MIN_DEMAND_SETPOINT = 0.1

async function runMarketUpdate() {
  // 1. Batch-fetch all data in parallel
  const [citiesRes, itemsRes, priceSheetsRes, assignmentsRes] = await Promise.all([
    supabase.from('cities').select('id, name, volatility'),
    supabase.from('items').select('id, name, base_price, tags').eq('active', true),
    supabase.from('price_sheets').select('id, city_id, item_id, price, demand_setpoint, integral'),
    supabase.from('city_tag_assignments').select('city_id, tag_id, city_tags(id, name, effects)').eq('active', true),
  ])

  if (citiesRes.error) throw new Error(`Fetch cities: ${citiesRes.error.message}`)
  if (itemsRes.error) throw new Error(`Fetch items: ${itemsRes.error.message}`)
  if (priceSheetsRes.error) throw new Error(`Fetch price_sheets: ${priceSheetsRes.error.message}`)
  if (assignmentsRes.error) throw new Error(`Fetch assignments: ${assignmentsRes.error.message}`)

  const cities = citiesRes.data
  const items = itemsRes.data
  const priceSheets = priceSheetsRes.data
  const assignments = assignmentsRes.data || []

  // 2. Index data for fast lookup
  const cityMap = Object.fromEntries(cities.map((c) => [c.id, c]))
  const itemMap = Object.fromEntries(items.map((i) => [i.id, i]))

  // Group tag effects by city_id
  const cityTagEffects = {}
  for (const a of assignments) {
    if (!cityTagEffects[a.city_id]) cityTagEffects[a.city_id] = []
    if (a.city_tags) cityTagEffects[a.city_id].push(a.city_tags)
  }

  // 3. Calculate all new prices in memory
  const updates = []

  for (const ps of priceSheets) {
    const city = cityMap[ps.city_id]
    const item = itemMap[ps.item_id]
    if (!city || !item) continue

    const tags = cityTagEffects[ps.city_id] || []

    // Calculate demand setpoint from active tags
    let demandSetpoint = 1.0
    for (const tag of tags) {
      const effects = tag.effects
      if (!effects) continue
      if (effects.goods && effects.goods[item.name]) {
        demandSetpoint += effects.goods[item.name]
      }
      if (effects.tags && item.tags) {
        for (const [category, effect] of Object.entries(effects.tags)) {
          if (item.tags.includes(category)) {
            demandSetpoint += effect
          }
        }
      }
    }
    demandSetpoint = Math.max(demandSetpoint, MIN_DEMAND_SETPOINT)

    // Price algorithm
    const targetPrice = item.base_price * (PRICE_MULTIPLIER_BASE + demandSetpoint * PRICE_MULTIPLIER_SCALE)
    const priceError = targetPrice - ps.price
    const integralNew = (ps.integral * INTEGRAL_DECAY) + (priceError * INTEGRAL_CONTRIBUTION)
    let newPrice = Math.max(ps.price + (priceError * DAILY_MOMENTUM) + integralNew, MIN_PRICE)

    // Jitter
    const jitter = city.volatility * JITTER_INTENSITY * (Math.random() * 2 - 1)
    newPrice = Math.max(newPrice * (1 + jitter), MIN_PRICE)

    updates.push({
      id: ps.id,
      city_id: ps.city_id,
      item_id: ps.item_id,
      price: Math.round(newPrice * 100) / 100,
      demand_setpoint: Math.round(demandSetpoint * 1000) / 1000,
      integral: Math.round(integralNew * 1000) / 1000,
    })
  }

  // 4. Write all updates in batches via upsert
  let itemsUpdated = 0
  const BATCH_SIZE = 100
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const batch = updates.slice(i, i + BATCH_SIZE)
    const { error } = await supabase
      .from('price_sheets')
      .upsert(batch, { onConflict: 'id' })

    if (error) throw new Error(`Batch upsert failed: ${error.message}`)
    itemsUpdated += batch.length
  }

  // 5. Handle expired tags + random events
  const today = localDateString()
  const { data: expired } = await supabase
    .from('city_tag_assignments')
    .select('id')
    .eq('is_permanent', false)
    .eq('active', true)
    .lte('expires_at', today)

  let tagsRemoved = 0
  if (expired && expired.length > 0) {
    const ids = expired.map((r) => r.id)
    await supabase.from('city_tag_assignments').delete().in('id', ids)
    tagsRemoved = ids.length
  }

  // Random event tags (25% chance per city)
  const { data: eventTags } = await supabase
    .from('city_tags')
    .select('id, name')
    .eq('can_be_event', true)
    .eq('active', true)

  let tagsAdded = 0
  if (eventTags && eventTags.length > 0) {
    const { data: currentAssignments } = await supabase
      .from('city_tag_assignments')
      .select('city_id, tag_id')
      .eq('active', true)

    const assignedSet = new Set(
      (currentAssignments || []).map((a) => `${a.city_id}|${a.tag_id}`)
    )

    const newAssignments = []
    for (const city of cities) {
      if (Math.random() < 0.25) {
        const tag = eventTags[Math.floor(Math.random() * eventTags.length)]
        if (assignedSet.has(`${city.id}|${tag.id}`)) continue

        const daysUntilExpiry = 3 + Math.floor(Math.random() * 5)
        const expiresAt = new Date()
        expiresAt.setDate(expiresAt.getDate() + daysUntilExpiry)

        newAssignments.push({
          city_id: city.id,
          tag_id: tag.id,
          is_permanent: false,
          expires_at: expiresAt.toISOString().split('T')[0],
          active: true,
        })
      }
    }

    if (newAssignments.length > 0) {
      const { error } = await supabase
        .from('city_tag_assignments')
        .insert(newAssignments)
      if (!error) tagsAdded = newAssignments.length
    }
  }

  return { itemsUpdated, tagsRemoved, tagsAdded }
}


// ============================================================
// TRANSACTION PROCESSING
// ============================================================
//
// Safety model (docs/playtest-stability-plan.md D3/D4):
//   1. Claim: due PENDING rows are atomically flipped to EXECUTING. Only
//      claimed rows are processed, so a rerun or overlapping run can never
//      process the same transaction twice.
//   2. Compute: all buy/sell logic runs in memory per transaction.
//   3. Apply: each transaction's effects are written as deltas (gold, cargo)
//      via atomic SQL functions, every write is checked, and the transaction
//      is marked COMPLETED or FAILED.
//   4. Sweep: any ship left non-READY with no PENDING/EXECUTING transaction
//      is reset to READY, so no ship can be stranded.

async function runTransactionProcessing() {
  const today = localDateString()
  const errors = []

  // 0. Recover rows left EXECUTING by an interrupted run (crash / kill mid-run).
  // Jobs are serialized, so nothing else can legitimately be EXECUTING now.
  // Their effects may be partially applied, so they are failed (never retried)
  // and their ships are freed by the sweep below.
  const { data: stale, error: staleError } = await supabase
    .from('transactions')
    .update({ status: 'FAILED' })
    .eq('status', 'EXECUTING')
    .select('id, player_id, ship_id')
  if (staleError) {
    log.error({ operation: 'recoverStaleExecuting', err: staleError }, 'Failed to recover stale EXECUTING transactions')
  } else if (stale && stale.length > 0) {
    log.error({ operation: 'recoverStaleExecuting', transactions: stale }, `Marked ${stale.length} transaction(s) left EXECUTING by an interrupted run as FAILED — review these players`)
  }

  // 1. Claim all due PENDING transactions
  const { data: claimed, error: claimError } = await supabase
    .from('transactions')
    .update({ status: 'EXECUTING' })
    .eq('status', 'PENDING')
    .lte('scheduled_date', today)
    .select('*')

  if (claimError) throw new Error(`Claim transactions: ${claimError.message}`)

  if (!claimed || claimed.length === 0) {
    const shipsRecovered = await sweepStuckShips()
    return { processed: 0, failed: 0, shipsRecovered, errors }
  }

  // Process in creation order so chained transactions behave deterministically
  const transactions = [...claimed].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))

  // 2. Load everything needed. If this fails nothing has been written yet,
  // so release the claim and let the next run retry.
  let ctx
  try {
    ctx = await loadTransactionContext(transactions)
  } catch (err) {
    const ids = transactions.map((t) => t.id)
    const { error: releaseError } = await supabase
      .from('transactions')
      .update({ status: 'PENDING' })
      .in('id', ids)
      .eq('status', 'EXECUTING')
    if (releaseError) {
      log.error({ operation: 'releaseClaim', err: releaseError, ids }, 'Failed to release claimed transactions; next run will mark them FAILED')
    }
    throw err
  }

  const { playerMap, shipMap, priceIndex, shipInvMap } = ctx

  // 3. Compute each transaction in memory
  const runningGold = {} // playerId -> gold after earlier transactions in this batch
  const outcomes = []    // { tx, ok, isReturn, goldDelta, cargoDeltas, error }

  for (const tx of transactions) {
    const actions = tx.actions?.action
    const isReturn = Array.isArray(actions) && actions.some((a) => a?.type === 'return')

    try {
      if (!Array.isArray(actions) || actions.length === 0) throw new Error('Invalid actions')
      for (const action of actions) {
        const problem = validateAction(action)
        if (problem) throw new Error(problem)
      }

      const player = playerMap[tx.player_id]
      if (!player) throw new Error('Player not found')
      if (!shipMap[tx.ship_id]) throw new Error('Ship not found')

      if (isReturn) {
        outcomes.push({ tx, ok: true, isReturn: true, goldDelta: 0, cargoDeltas: {} })
        continue
      }

      const cityPrices = priceIndex[tx.target_city_id] || {}
      const cargoBefore = shipInvMap[tx.ship_id] || {}
      const cargo = { ...cargoBefore } // work on a copy; committed only on success
      const goldBefore = runningGold[tx.player_id] ?? Number(player.gold)
      let gold = goldBefore

      for (const action of actions) {
        const price = cityPrices[action.itemName]
        if (price === undefined) throw new Error(`No price for ${action.itemName} in target city`)

        if (action.type === 'buy') {
          const qty = Math.min(action.quantity, Math.floor(gold / price))
          if (qty > 0) {
            gold -= price * qty
            cargo[action.itemName] = (cargo[action.itemName] || 0) + qty
          }
          if (qty < action.quantity) {
            log.info({ transactionId: tx.id, item: action.itemName, requested: action.quantity, filled: qty, gold }, 'Partial buy — insufficient gold')
          }
        } else if (action.type === 'sell') {
          const qty = Math.min(action.quantity, cargo[action.itemName] || 0)
          if (qty > 0) {
            cargo[action.itemName] -= qty
            gold += price * qty
          }
          if (qty < action.quantity) {
            log.info({ transactionId: tx.id, item: action.itemName, requested: action.quantity, filled: qty }, 'Partial sell — insufficient cargo')
          }
        }
      }

      // Commit to in-memory state so later transactions in the batch see it
      runningGold[tx.player_id] = gold
      shipInvMap[tx.ship_id] = cargo
      outcomes.push({
        tx,
        ok: true,
        isReturn: false,
        goldDelta: gold - goldBefore,
        cargoDeltas: diffQuantities(cargoBefore, cargo),
      })
    } catch (err) {
      log.warn({ operation: 'processTransaction', transactionId: tx.id, playerId: tx.player_id, shipId: tx.ship_id, targetCityId: tx.target_city_id, err }, `Transaction failed: ${err.message}`)
      outcomes.push({ tx, ok: false, isReturn, error: err.message })
    }
  }

  // 4. Apply effects, one transaction at a time
  const completedIds = []
  const failedIds = []
  const needsReturnTrip = [] // trade transactions whose ship must sail home
  const shipsToReady = new Set()
  const returnedShips = new Set()

  for (const o of outcomes) {
    const { tx } = o

    if (!o.ok) {
      failedIds.push(tx.id)
      // A failed outbound trade still needs to bring the ship home.
      // A failed return trip is left to the sweep (ship -> READY, cargo stays aboard).
      if (!o.isReturn) needsReturnTrip.push(tx)
      continue
    }

    try {
      if (o.isReturn) {
        // Unload the ship once, even if several return trips for it were claimed
        if (!returnedShips.has(tx.ship_id)) {
          returnedShips.add(tx.ship_id)
          const cargo = shipInvMap[tx.ship_id] || {}
          for (const [itemName, qty] of Object.entries(cargo)) {
            if (qty <= 0) continue
            await adjustPlayerItem(tx.player_id, itemName, qty)
            await adjustShipItem(tx.ship_id, itemName, -qty)
          }
          shipInvMap[tx.ship_id] = {}
        }
        shipsToReady.add(tx.ship_id)
      } else {
        if (o.goldDelta !== 0) await adjustPlayerGold(tx.player_id, o.goldDelta)
        for (const [itemName, delta] of Object.entries(o.cargoDeltas)) {
          await adjustShipItem(tx.ship_id, itemName, delta)
        }
        needsReturnTrip.push(tx)
      }
      completedIds.push(tx.id)
    } catch (err) {
      // Effects may be partially applied. Fail the transaction (never retried)
      // and send the ship home; the error is logged for manual review.
      log.error({ operation: 'applyTransaction', transactionId: tx.id, playerId: tx.player_id, shipId: tx.ship_id, err }, `Failed applying transaction effects: ${err.message}`)
      errors.push(`Transaction ${tx.id}: ${err.message}`)
      failedIds.push(tx.id)
      if (!o.isReturn) needsReturnTrip.push(tx)
    }
  }

  // 5. Record outcomes
  await updateTransactionStatus(completedIds, 'COMPLETED', errors)
  await updateTransactionStatus(failedIds, 'FAILED', errors)

  // 6. Ships back home -> READY
  if (shipsToReady.size > 0) {
    const { error } = await supabase.from('ships').update({ status: 'READY' }).in('id', [...shipsToReady])
    if (error) {
      log.error({ operation: 'setShipsReady', err: error }, 'Failed to set returned ships READY')
      errors.push(`Set ships READY: ${error.message}`)
    }
  }

  // 7. Ships finished trading (or failed) -> RETURNING + schedule the return trip
  if (needsReturnTrip.length > 0) {
    await scheduleReturnTrips(needsReturnTrip, shipMap, playerMap, errors)
  }

  // 8. Safety net: free any ship with no transaction to bring it home
  const shipsRecovered = await sweepStuckShips()

  const processed = completedIds.length
  const failed = failedIds.length
  return { processed, failed, shipsRecovered, errors }
}

/**
 * Fetch players, ships, prices and cargo for a batch of transactions.
 * Throws on any read error.
 */
async function loadTransactionContext(transactions) {
  const playerIds = [...new Set(transactions.map((t) => t.player_id))]
  const shipIds = [...new Set(transactions.map((t) => t.ship_id))]
  const cityIds = [...new Set(transactions.map((t) => t.target_city_id))]

  const [playersRes, shipsRes, pricesRes, cargoRes] = await Promise.all([
    supabase.from('players').select('id, gold, home_port_id').in('id', playerIds),
    supabase.from('ships').select('id, player_id, speed').in('id', shipIds),
    supabase.from('price_sheets').select('city_id, price, items!inner(name)').in('city_id', cityIds),
    supabase.from('ship_inventories').select('ship_id, item_name, quantity').in('ship_id', shipIds),
  ])

  if (playersRes.error) throw new Error(`Fetch players: ${playersRes.error.message}`)
  if (shipsRes.error) throw new Error(`Fetch ships: ${shipsRes.error.message}`)
  if (pricesRes.error) throw new Error(`Fetch price_sheets: ${pricesRes.error.message}`)
  if (cargoRes.error) throw new Error(`Fetch ship_inventories: ${cargoRes.error.message}`)

  const playerMap = Object.fromEntries((playersRes.data || []).map((p) => [p.id, p]))
  const shipMap = Object.fromEntries((shipsRes.data || []).map((s) => [s.id, s]))

  const priceIndex = {} // cityId -> itemName -> price
  for (const row of (pricesRes.data || [])) {
    if (!priceIndex[row.city_id]) priceIndex[row.city_id] = {}
    priceIndex[row.city_id][row.items.name] = Number(row.price)
  }

  const shipInvMap = {} // shipId -> itemName -> quantity
  for (const row of (cargoRes.data || [])) {
    if (!shipInvMap[row.ship_id]) shipInvMap[row.ship_id] = {}
    shipInvMap[row.ship_id][row.item_name] = row.quantity
  }

  return { playerMap, shipMap, priceIndex, shipInvMap }
}

/**
 * Set status on a list of claimed (EXECUTING) transactions. Errors are logged
 * and collected; rows left EXECUTING are failed by the next run.
 */
async function updateTransactionStatus(ids, status, errors) {
  if (ids.length === 0) return
  const { error } = await supabase.from('transactions').update({ status }).in('id', ids).eq('status', 'EXECUTING')
  if (error) {
    log.error({ operation: 'updateTransactionStatus', status, ids, err: error }, `Failed to mark transactions ${status}`)
    errors.push(`Mark ${status}: ${error.message}`)
  }
}

/**
 * Set ships to RETURNING and insert their return-trip transactions.
 * Ships whose return trip can't be built or inserted are left for the sweep.
 */
async function scheduleReturnTrips(transactions, shipMap, playerMap, errors) {
  const { rows, skipped } = await buildReturnTrips(transactions, shipMap, playerMap)

  if (skipped.length > 0) {
    log.warn({ operation: 'buildReturnTrips', skipped }, `Could not build ${skipped.length} return trip(s); ships will be reset to READY by the sweep`)
  }
  if (rows.length === 0) return

  const shipIds = [...new Set(rows.map((r) => r.ship_id))]
  const { error: insertError } = await supabase.from('transactions').insert(rows)
  if (insertError) {
    log.error({ operation: 'insertReturnTrips', err: insertError, shipIds }, 'Failed to insert return trips; ships will be reset to READY by the sweep')
    errors.push(`Insert return trips: ${insertError.message}`)
    return
  }

  const { error: shipError } = await supabase.from('ships').update({ status: 'RETURNING' }).in('id', shipIds)
  if (shipError) {
    // Return trips exist, so ships will still come home; status is cosmetic here
    log.error({ operation: 'setShipsReturning', err: shipError, shipIds }, 'Failed to set ships RETURNING')
    errors.push(`Set ships RETURNING: ${shipError.message}`)
  }
}

/**
 * Build return trip transaction rows for a set of transactions.
 * @returns {Promise<{ rows: object[], skipped: Array<{ transactionId: string, reason: string }> }>}
 */
async function buildReturnTrips(transactions, shipMap, playerMap) {
  const skipped = []

  // Fetch all city locations in one query
  const cityIds = new Set()
  for (const tx of transactions) {
    cityIds.add(tx.target_city_id)
    const player = playerMap[tx.player_id]
    if (player?.home_port_id) cityIds.add(player.home_port_id)
  }

  const { data: cityData, error } = await supabase
    .from('cities')
    .select('id, location')
    .in('id', [...cityIds])

  if (error) {
    return { rows: [], skipped: transactions.map((tx) => ({ transactionId: tx.id, reason: `fetch cities: ${error.message}` })) }
  }

  const cityLocationMap = Object.fromEntries((cityData || []).map((c) => [c.id, c.location]))

  // One return trip per ship, even if several of its transactions were processed
  const seenShips = new Set()
  const rows = []
  for (const tx of transactions) {
    if (seenShips.has(tx.ship_id)) continue

    const ship = shipMap[tx.ship_id]
    const player = playerMap[tx.player_id]
    if (!ship || !player) { skipped.push({ transactionId: tx.id, reason: 'ship or player not found' }); continue }

    const target = cityLocationMap[tx.target_city_id]
    const home = cityLocationMap[player.home_port_id]
    if (!target || !home) { skipped.push({ transactionId: tx.id, reason: 'city location missing' }); continue }

    const distance = Math.sqrt(Math.pow(home.x - target.x, 2) + Math.pow(home.y - target.y, 2))
    const travelDays = Math.max(1, Math.ceil(distance / ship.speed))

    // TODO: PLAYTEST OVERRIDE — return trips resolve immediately.
    // To restore real travel times, use `travelDays` here instead of 0.
    const playtestTravelDays = 0
    log.debug({ transactionId: tx.id, travelDays, playtestTravelDays }, 'Scheduling return trip')
    const returnDate = new Date()
    returnDate.setDate(returnDate.getDate() + playtestTravelDays)

    seenShips.add(tx.ship_id)
    rows.push({
      player_id: tx.player_id,
      ship_id: tx.ship_id,
      transaction_type: 'TRANSFER',
      actions: { action: [{ type: 'return' }] },
      target_city_id: player.home_port_id,
      scheduled_date: localDateString(returnDate),
      status: 'PENDING',
    })
  }

  return { rows, skipped }
}

/**
 * Reset to READY any ship that is not READY and has no PENDING or EXECUTING
 * transaction — i.e. nothing will ever bring it home. Cargo stays aboard and
 * can be unloaded by the player.
 * @returns {Promise<number>} Number of ships recovered
 */
async function sweepStuckShips() {
  const { data: ships, error } = await supabase
    .from('ships')
    .select('id, player_id, status')
    .neq('status', 'READY')

  if (error) {
    log.error({ operation: 'sweepStuckShips', err: error }, 'Failed to load ships for stuck-ship sweep')
    return 0
  }
  if (!ships || ships.length === 0) return 0

  const { data: active, error: activeError } = await supabase
    .from('transactions')
    .select('ship_id')
    .in('status', ['PENDING', 'EXECUTING'])
    .in('ship_id', ships.map((s) => s.id))

  if (activeError) {
    log.error({ operation: 'sweepStuckShips', err: activeError }, 'Failed to load active transactions for stuck-ship sweep')
    return 0
  }

  const activeShips = new Set((active || []).map((t) => t.ship_id))
  const stuck = ships.filter((s) => !activeShips.has(s.id))
  if (stuck.length === 0) return 0

  const { error: updateError } = await supabase
    .from('ships')
    .update({ status: 'READY' })
    .in('id', stuck.map((s) => s.id))
    .neq('status', 'READY')

  if (updateError) {
    log.error({ operation: 'sweepStuckShips', err: updateError }, 'Failed to reset stuck ships')
    return 0
  }

  log.warn({ operation: 'sweepStuckShips', ships: stuck }, `Stuck ship reset: ${stuck.length} ship(s) had no transaction to bring them home and were set READY`)
  return stuck.length
}


// ============================================================
// FACTORY PROCESSING
// ============================================================
//
// Production is computed in memory against a snapshot, then only the
// *changes* are written, as deltas via atomic SQL functions. Previously every
// factory owner's inventory was deleted and re-inserted on every run, which
// could wipe inventories (docs/playtest-stability-plan.md D2).

async function runFactoryProcessing() {
  const errors = []

  // 1. Fetch all active factories
  const { data: factories, error: factError } = await supabase
    .from('factories')
    .select('*')
    .eq('active', true)

  if (factError) throw new Error(`Fetch factories: ${factError.message}`)
  if (!factories || factories.length === 0) return { processed: 0, skipped: 0, failed: 0, errors }

  // 2. Fetch inventories and gold for factory owners
  const playerIds = [...new Set(factories.map((f) => f.player_id))]
  const [invRes, playersRes] = await Promise.all([
    supabase.from('player_inventories').select('player_id, item_name, quantity').in('player_id', playerIds),
    supabase.from('players').select('id, gold').in('id', playerIds),
  ])

  if (invRes.error) throw new Error(`Fetch player_inventories: ${invRes.error.message}`)
  if (playersRes.error) throw new Error(`Fetch players: ${playersRes.error.message}`)

  // Snapshot (for diffing) and working copy: playerId -> { itemName: quantity }
  const invBefore = {}
  for (const row of (invRes.data || [])) {
    if (!invBefore[row.player_id]) invBefore[row.player_id] = {}
    invBefore[row.player_id][row.item_name] = row.quantity
  }
  const invMap = {}
  for (const [playerId, inv] of Object.entries(invBefore)) invMap[playerId] = { ...inv }

  const goldBefore = {}
  for (const p of (playersRes.data || [])) goldBefore[p.id] = Number(p.gold)
  const goldMap = { ...goldBefore }

  // 3. Process factories in memory
  let processed = 0
  let skipped = 0
  let failed = 0

  log.info({ operation: 'runFactoryProcessing', totalFactories: factories.length }, `Processing ${factories.length} active factories`)

  for (const factory of factories) {
    try {
      const output = normalizeJsonb(factory.output_production)
      if (!output || !output.item || typeof output.quantity !== 'number') {
        log.warn({ operation: 'runFactoryProcessing', factoryId: factory.id, playerId: factory.player_id, outputProduction: factory.output_production }, 'Skipping malformed factory: invalid output_production')
        failed++
        continue
      }

      const inputList = normalizeInputRequirements(normalizeJsonb(factory.input_requirements))
      const inv = invMap[factory.player_id] || (invMap[factory.player_id] = {})
      const playerGold = goldMap[factory.player_id] || 0

      // Check all inputs are satisfied (Gold against player gold, others against inventory)
      const missing = inputList.find((req) =>
        req.item === 'Gold' ? playerGold < req.quantity : (inv[req.item] || 0) < req.quantity
      )
      if (missing) {
        const have = missing.item === 'Gold' ? playerGold : (inv[missing.item] || 0)
        log.debug({ operation: 'runFactoryProcessing', factoryId: factory.id, playerId: factory.player_id, missingItem: missing.item, have, need: missing.quantity }, `Factory skipped: insufficient input "${missing.item}"`)
        skipped++
        continue
      }

      // Consume inputs
      for (const req of inputList) {
        if (req.item === 'Gold') goldMap[factory.player_id] = (goldMap[factory.player_id] || 0) - req.quantity
        else inv[req.item] = (inv[req.item] || 0) - req.quantity
      }

      // Produce output
      if (output.item === 'Gold') goldMap[factory.player_id] = (goldMap[factory.player_id] || 0) + output.quantity
      else inv[output.item] = (inv[output.item] || 0) + output.quantity

      processed++
      log.debug({ operation: 'runFactoryProcessing', factoryId: factory.id, playerId: factory.player_id, outputItem: output.item, outputQuantity: output.quantity }, `Factory produced ${output.quantity}x ${output.item}`)
    } catch (err) {
      log.error({ operation: 'runFactoryProcessing', factoryId: factory.id, playerId: factory.player_id, err }, `Factory processing error: ${err.message}`)
      failed++
    }
  }

  // 4. Write only what changed, as deltas
  for (const playerId of playerIds) {
    try {
      const itemDeltas = diffQuantities(invBefore[playerId], invMap[playerId])
      for (const [itemName, delta] of Object.entries(itemDeltas)) {
        await adjustPlayerItem(playerId, itemName, delta)
      }

      const goldDelta = (goldMap[playerId] ?? 0) - (goldBefore[playerId] ?? 0)
      if (goldDelta !== 0) await adjustPlayerGold(playerId, goldDelta)
    } catch (err) {
      log.error({ operation: 'writeFactoryResults', playerId, err }, `Failed writing factory results: ${err.message}`)
      errors.push(`Player ${playerId}: ${err.message}`)
    }
  }

  log.info({ operation: 'runFactoryProcessing', processed, skipped, failed, writeErrors: errors.length, total: factories.length }, `Factory processing complete: ${processed} produced, ${skipped} skipped (insufficient inputs), ${failed} failed`)

  return { processed, skipped, failed, errors }
}
