/**
 * The default `exchange` setting: what the Exchange sells, and how often it restocks.
 * Migration 028 saves the same value in `configurations`, where admins change it.
 *
 * - refresh_days: every shop restocks on day 1, 1 + refresh_days, and so on
 * - offers: how many offers each player gets. The first is always a ship and the second a building.
 * - reroll_cost: gold to replace the unsold offers, once per restock
 * - price_growth: each ship (or building) a player owns beyond their first makes the next one dearer by this share
 * - weight: how often a template is picked, against the others it competes with
 *
 * Buildings whose output is Gold are shops: they sell goods at a fixed price, without a ship.
 * Prices were tuned with `npm run simulate`.
 */

const out = (item, quantity) => ({ item, quantity })
const needs = (...pairs) => pairs.map(([item, quantity]) => ({ item, quantity }))
const building = (name, price, weight, input_requirements, output_production) =>
  ({ name, price, weight, input_requirements, output_production })

const EXCHANGE_DEFAULT = {
  refresh_days: 6,
  offers: 4,
  reroll_cost: 75,
  price_growth: 0.25,
  ships: [
    { name: 'Sloop', price: 600, weight: 6, speed: 1, cargo_capacity: 20 },
    { name: 'Cutter', price: 750, weight: 3, speed: 2, cargo_capacity: 15 },
    { name: 'Merchantman', price: 950, weight: 2, speed: 1, cargo_capacity: 35 },
    { name: 'Clipper', price: 1400, weight: 1, speed: 3, cargo_capacity: 25 },
  ],
  factories: [
    // Raw goods, from nothing
    building('Farm', 400, 3, [], out('Grain', 3)),
    building('Lumber Camp', 400, 3, [], out('Wood', 3)),
    building('Quarry', 400, 2, [], out('Stone', 3)),
    building('Iron Mine', 400, 2, [], out('Iron Ore', 3)),
    building('Ranch', 450, 2, [], out('Livestock', 2)),
    building('Orchard', 450, 1, [], out('Fruit', 2)),
    building('Gem Mine', 500, 1, [], out('Gemstones', 2)),
    // Converters
    building('Flour Mill', 450, 4, needs(['Grain', 4]), out('Flour', 5)),
    building('Ironworks', 500, 4, needs(['Iron Ore', 3], ['Wood', 2]), out('Iron', 3)),
    building('Tailor', 600, 3, needs(['Textiles', 2], ['Livestock', 1]), out('Clothing', 2)),
    building('Galley Kitchen', 900, 2, needs(['Flour', 2], ['Livestock', 1], ['Water', 2]), out('Rations', 2)),
    building("Mason's Yard", 1000, 2, needs(['Stone', 2], ['Wood', 1], ['Iron', 1]), out('Building Materials', 2)),
    building('Toolmaker', 1200, 1, needs(['Iron', 2], ['Wood', 2]), out('Tools', 2)),
    building('Armory', 1200, 1, needs(['Iron', 2], ['Wood', 2]), out('Armor and Weapons', 2)),
    // Shops: goods in, gold out
    building('Granary', 250, 1, needs(['Grain', 4]), out('Gold', 40)),
    building('Water Works', 250, 1, needs(['Water', 4]), out('Gold', 40)),
    building("Weaver's Stall", 250, 1, needs(['Textiles', 4]), out('Gold', 40)),
    building('Assay Office', 250, 1, needs(['Iron Ore', 4]), out('Gold', 40)),
    building('Stoneworks', 250, 1, needs(['Stone', 4]), out('Gold', 40)),
    building('Lumber Yard', 250, 1, needs(['Wood', 4]), out('Gold', 40)),
    building('Bakery', 350, 1, needs(['Flour', 4]), out('Gold', 60)),
    building('Tavern', 400, 1, needs(['Grain', 3], ['Water', 3]), out('Gold', 66)),
    building('Clothier', 450, 1, needs(['Clothing', 2]), out('Gold', 80)),
    building('Bank', 1000, 1, [], out('Gold', 20)),
  ],
}

module.exports = { EXCHANGE_DEFAULT }
