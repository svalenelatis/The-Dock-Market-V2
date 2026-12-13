const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { getSetting } = require('./settings')
const { getCurrentDay } = require('./clock')

/**
 * City prices and the tags that move them. See docs/game-design.md (Prices).
 */

const PRICE_MULTIPLIER_BASE = 0.2
const PRICE_MULTIPLIER_SCALE = 0.9
const DAILY_MOMENTUM = 0.3
const INTEGRAL_CONTRIBUTION = 0.2
const INTEGRAL_DECAY = 0.9
const JITTER_INTENSITY = 0.1
const MIN_PRICE = 0.01
const MIN_DEMAND_SETPOINT = 0.1
const BATCH_SIZE = 100

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places

/**
 * Demand for an item, given the effects of a city's tags.
 * @param {{ name: string, tags: string[] }} item
 * @param {Array<{ goods?: Record<string, number>, tags?: Record<string, number> }>} effects
 */
function demandFor(item, effects) {
  let demand = 1
  for (const { goods = {}, tags = {} } of effects) {
    demand += goods[item.name] || 0
    for (const category of item.tags || []) demand += tags[category] || 0
  }
  return Math.max(demand, MIN_DEMAND_SETPOINT)
}

/**
 * One step of the price algorithm. Pure: no database and no randomness.
 * @param {object} p
 * @param {number} p.price - Current price
 * @param {number} p.integral - Drift carried over from earlier steps
 * @param {number} p.basePrice
 * @param {number} p.demand - From demandFor()
 * @param {number} p.jitter - Random change as a fraction, e.g. 0.01 for +1%
 * @returns {{ price: number, integral: number }}
 */
function nextPrice({ price, integral, basePrice, demand, jitter }) {
  const target = basePrice * (PRICE_MULTIPLIER_BASE + demand * PRICE_MULTIPLIER_SCALE)
  const error = target - price
  const drift = integral * INTEGRAL_DECAY + error * INTEGRAL_CONTRIBUTION
  const moved = Math.max(price + error * DAILY_MOMENTUM + drift, MIN_PRICE)
  return { price: round(Math.max(moved * (1 + jitter), MIN_PRICE), 2), integral: round(drift, 3) }
}

/**
 * Move every price, then remove expired tags and start random events.
 * @param {number} day
 */
async function runMarketUpdate(day) {
  const cities = unwrap(await supabase.from('cities').select('id, name, volatility'), 'Cities')
  const itemsUpdated = await updatePrices(cities)
  const tagsRemoved = await removeExpiredTags(day)
  const tagsAdded = await startRandomEvents(cities, day)
  return { itemsUpdated, tagsRemoved, tagsAdded }
}

async function updatePrices(cities) {
  const [itemsRes, sheetsRes, assignmentsRes] = await Promise.all([
    supabase.from('items').select('id, name, base_price, tags').eq('active', true),
    supabase.from('price_sheets').select('id, city_id, item_id, price, demand_setpoint, integral'),
    supabase.from('city_tag_assignments').select('city_id, city_tags(effects, active)').eq('active', true),
  ])
  const itemsById = new Map(unwrap(itemsRes, 'Items').map((i) => [i.id, i]))
  const citiesById = new Map(cities.map((c) => [c.id, c]))

  const effectsByCity = {}
  for (const { city_id, city_tags: tag } of unwrap(assignmentsRes, 'City tags')) {
    if (!tag?.active || !tag.effects) continue // a deleted tag has no effect
    (effectsByCity[city_id] ||= []).push(tag.effects)
  }

  const updates = []
  for (const sheet of unwrap(sheetsRes, 'Prices')) {
    const city = citiesById.get(sheet.city_id)
    const item = itemsById.get(sheet.item_id)
    if (!city || !item) continue // retired items keep their last price

    const demand = demandFor(item, effectsByCity[city.id] || [])
    const jitter = city.volatility * JITTER_INTENSITY * (Math.random() * 2 - 1)
    const next = nextPrice({ price: sheet.price, integral: sheet.integral, basePrice: item.base_price, demand, jitter })
    updates.push({ id: sheet.id, city_id: city.id, item_id: item.id, demand_setpoint: round(demand, 3), ...next })
  }

  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    unwrap(await supabase.from('price_sheets').upsert(updates.slice(i, i + BATCH_SIZE), { onConflict: 'id' }), 'Prices')
  }
  return updates.length
}

async function removeExpiredTags(day) {
  const removed = unwrap(await supabase
    .from('city_tag_assignments')
    .delete()
    .eq('is_permanent', false)
    .eq('active', true)
    .lte('expires_on_day', day)
    .select('id'), 'Expired tags')
  return removed.length
}

async function startRandomEvents(cities, day) {
  const chance = await getSetting('random_tag_chance')
  const [tagsRes, currentRes] = await Promise.all([
    supabase.from('city_tags').select('id').eq('can_be_event', true).eq('active', true),
    supabase.from('city_tag_assignments').select('city_id, tag_id').eq('active', true),
  ])
  const eventTags = unwrap(tagsRes, 'Event tags')
  if (eventTags.length === 0) return 0
  const current = new Set(unwrap(currentRes, 'City tags').map((a) => `${a.city_id}|${a.tag_id}`))

  const events = []
  for (const city of cities) {
    if (Math.random() >= chance) continue
    const tag = eventTags[Math.floor(Math.random() * eventTags.length)]
    if (current.has(`${city.id}|${tag.id}`)) continue

    const days = 3 + Math.floor(Math.random() * 5) // 3-7
    events.push({ city_id: city.id, tag_id: tag.id, is_permanent: false, expires_on_day: day + days })
  }
  await saveAssignments(events)
  return events.length
}

/**
 * Save tag assignments as active. A city can hold one row per tag, so a removed
 * (inactive) row is reused.
 */
async function saveAssignments(assignments) {
  if (assignments.length === 0) return []
  const rows = assignments.map((a) => ({ ...a, active: true, assigned_at: new Date().toISOString() }))
  return unwrap(await supabase
    .from('city_tag_assignments')
    .upsert(rows, { onConflict: 'city_id,tag_id' })
    .select('id, city_id, tag_id, is_permanent, expires_on_day, active, assigned_at'), 'City tags')
}

/**
 * Check how long a temporary tag should last.
 * @param {number} days - How many more days it affects prices
 */
function requireDuration(days) {
  if (!Number.isInteger(days) || days < 1 || days > 1000) throw new UserError('days must be a whole number from 1 to 1,000')
}

/**
 * Give a city a tag.
 * @param {{ cityId: string, tagId: string, days: number|null }} assignment - days is null for a permanent tag
 */
async function assignTag({ cityId, tagId, days }) {
  if (days !== null) requireDuration(days)
  const existing = unwrap(await supabase
    .from('city_tag_assignments').select('id, active').eq('city_id', cityId).eq('tag_id', tagId).maybeSingle(), 'City tag')
  if (existing?.active) throw new UserError('This tag is already assigned to this city', 409)

  const [saved] = await saveAssignments([
    { city_id: cityId, tag_id: tagId, is_permanent: days === null, expires_on_day: days === null ? null : (await getCurrentDay()) + days },
  ])
  return saved
}

/**
 * Give a city permanent tags, by name.
 * @param {string} cityId
 * @param {string[]} tagNames
 */
async function assignPermanentTags(cityId, tagNames) {
  if (tagNames.length === 0) return
  const tags = unwrap(await supabase.from('city_tags').select('id, name').in('name', tagNames), 'City tags')
  await saveAssignments(tags.map((t) => ({ city_id: cityId, tag_id: t.id, is_permanent: true, expires_on_day: null })))
}

module.exports = { demandFor, nextPrice, runMarketUpdate, requireDuration, assignTag, assignPermanentTags }
