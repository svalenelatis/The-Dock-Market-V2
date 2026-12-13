const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { getSetting } = require('./settings')
const { getCurrentDay } = require('./clock')
const { rateFor, settledLevel, nextLevel, priceAt, levelFor, highestPrice } = require('./pricing')

/**
 * City prices and the tags that move them. The rules for prices are in pricing.js.
 * See docs/game-design.md (Prices).
 */

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places

/**
 * Move every price, then remove expired tags and start random events.
 * @param {number} day
 */
async function runMarketUpdate(day) {
  const cities = await getOpenCities()
  const itemsUpdated = await moveStock(cities, ({ volatility, ...rates }) => nextLevel({ ...rates, luck: volatility * (Math.random() * 2 - 1) }))
  const tagsRemoved = await removeExpiredTags(day)
  const tagsAdded = await startRandomEvents(cities, day)
  return { itemsUpdated, tagsRemoved, tagsAdded }
}

/** Put every city's stock and prices where its tags make them settle, for a new game. */
async function settlePrices() {
  await moveStock(await getOpenCities(), settledLevel)
}

async function getOpenCities() {
  return unwrap(await supabase.from('cities').select('id, volatility').eq('active', true), 'Cities')
}

/**
 * Change the stock of every item in these cities, and the prices with it. They are
 * saved in one statement, so either all of them move or none do.
 * @param {Array<{ id: string, volatility: number }>} cities
 * @param {(p: { level: number, supply: number, demand: number, volatility: number }) => number} move - Returns the new level
 * @returns {Promise<number>} How many prices were set
 */
async function moveStock(cities, move) {
  const [itemsRes, sheetsRes, assignmentsRes] = await Promise.all([
    supabase.from('items').select('id, name, base_price, tags').eq('active', true),
    supabase.from('price_sheets').select('city_id, item_id, stock_level'),
    supabase.from('city_tag_assignments').select('city_id, city_tags(effects, active)').eq('active', true),
  ])
  const itemsById = new Map(unwrap(itemsRes, 'Items').map((i) => [i.id, i]))
  const citiesById = new Map(cities.map((c) => [c.id, c]))
  const tagsByCity = {}
  for (const { city_id, ...assignment } of unwrap(assignmentsRes, 'City tags')) {
    (tagsByCity[city_id] ||= []).push(assignment)
  }

  const rows = []
  for (const { city_id, item_id, stock_level } of unwrap(sheetsRes, 'Prices')) {
    const city = citiesById.get(city_id)
    const item = itemsById.get(item_id)
    if (!city || !item) continue // retired cities and items keep their stock and price

    const level = move({ level: Number(stock_level), volatility: Number(city.volatility), ...ratesFor(item, tagsByCity[city_id] || []) })
    rows.push({ city_id, item_id, basePrice: Number(item.base_price), level })
  }
  await saveStock(rows)
  return rows.length
}

/** Supply and demand for an item in a city with these tags. A retired tag has no effect. */
function ratesFor(item, assignments) {
  const effects = assignments.map((a) => a.city_tags).filter((tag) => tag?.active && tag.effects).map((tag) => tag.effects)
  return { supply: rateFor('supply', item, effects), demand: rateFor('demand', item, effects) }
}

/**
 * Save new stock levels with the prices they lead to. Only call it while running a day
 * or through lib/jobLock.js: the levels replace what is saved.
 * @param {Array<{ city_id: string, item_id: string, basePrice: number, level: number }>} rows
 */
async function saveStock(rows) {
  if (rows.length === 0) return
  unwrap(await supabase.from('price_sheets').upsert(rows.map(({ city_id, item_id, basePrice, level }) => (
    { city_id, item_id, stock_level: round(level, 8), price: priceAt({ basePrice, level }) }
  )), { onConflict: 'city_id,item_id' }), 'Prices')
}

async function removeExpiredTags(day) {
  const removed = unwrap(await supabase
    .from('city_tag_assignments')
    .delete()
    .eq('is_permanent', false)
    .eq('active', true)
    .lte('expires_on_day', day)
    .select('id, tag_id'), 'Expired tags')
  await deleteOverrideTags(removed.map((a) => a.tag_id))
  return removed.length
}

/** A price override's tag is made for one city, so it goes when the override does. Other tags are kept. */
async function deleteOverrideTags(tagIds) {
  if (tagIds.length === 0) return
  unwrap(await supabase.from('city_tags').delete().eq('is_admin_override', true).in('id', tagIds), 'Price overrides')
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

/** Take a tag, event or price override away from a city now. */
async function removeAssignment(id) {
  const [removed] = unwrap(await supabase.from('city_tag_assignments').delete().eq('id', id).select(), 'Assignment')
  if (!removed) throw new UserError('Assignment not found', 404)
  await deleteOverrideTags([removed.tag_id])
  return removed
}

/**
 * A city's prices and stock, for the admin panel.
 * @returns {Promise<Array<{ item_id: string, name: string, active: boolean, base_price: number, price: number, target: number, stock: number, normal_stock: number }>>}
 *   `target` is where the price settles if nothing changes
 */
async function getCityPrices(cityId) {
  const [normal, sheetsRes, assignmentsRes] = await Promise.all([
    getNormalStock([cityId]),
    supabase.from('price_sheets').select('item_id, price, stock_level, items!inner(name, base_price, tags, active)').eq('city_id', cityId),
    supabase.from('city_tag_assignments').select('city_tags(effects, active)').eq('city_id', cityId).eq('active', true),
  ])
  const assignments = unwrap(assignmentsRes, 'City tags')
  return unwrap(sheetsRes, 'Prices')
    .map(({ item_id, price, stock_level, items: item }) => ({
      item_id,
      name: item.name,
      active: item.active,
      base_price: item.base_price,
      price: Number(price),
      target: priceAt({ basePrice: Number(item.base_price), level: settledLevel(ratesFor(item, assignments)) }),
      stock: Math.round(stock_level * normal[cityId]),
      normal_stock: Math.round(normal[cityId]),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * How much of each item these cities normally hold.
 * @param {string[]} cityIds
 * @returns {Promise<Record<string, number>>} By city ID
 */
async function getNormalStock(cityIds) {
  const [perSize, citiesRes] = await Promise.all([
    getSetting('normal_stock'),
    supabase.from('cities').select('id, size').in('id', cityIds),
  ])
  return Object.fromEntries(unwrap(citiesRes, 'Cities').map((c) => [c.id, c.size * perSize]))
}

/**
 * Set a price now, by changing the stock to match. It moves back toward its target
 * from the next day. Call it through lib/jobLock.js.
 */
async function setPrice(cityId, itemId, price) {
  if (typeof price !== 'number' || !(price >= 0.01)) throw new UserError('Price must be a number of at least 0.01')
  const sheet = unwrap(await supabase
    .from('price_sheets').select('price, items!inner(base_price)').eq('city_id', cityId).eq('item_id', itemId).single(), 'Price')
  const basePrice = Number(sheet.items.base_price)
  const highest = highestPrice(basePrice)
  if (price > highest) throw new UserError(`With this base price, the price can be at most ${highest}`)
  await saveStock([{ city_id: cityId, item_id: itemId, basePrice, level: levelFor({ basePrice, price }) }])
  return { previous: Number(sheet.price) }
}

module.exports = { runMarketUpdate, settlePrices, saveStock, getNormalStock, requireDuration, assignTag, removeAssignment, getCityPrices, setPrice }
