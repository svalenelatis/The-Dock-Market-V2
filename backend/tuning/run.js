const { parseArgs } = require('node:util')
const { RULES, NORMAL_STOCK } = require('../game/pricing')
const { SCENARIO, loadWorld, runSimulation } = require('./simulate')

/** `npm run simulate -- --players 100 --stock 2400`. Run it with --help for the options. */

const OPTIONS = {
  players: [SCENARIO.players, 'Simulated players'],
  ships: [SCENARIO.ships, 'Ships each'],
  cargo: [SCENARIO.cargo, 'Cargo space of each ship'],
  days: [SCENARIO.days, 'Game days. 180 is 30 real days at 4 hours each, and 540 a season of 3 months'],
  exchange: [1, 'Players buy from the Exchange: 1, or 0 never'],
  events: [0.2, 'Chance of an event in each city, each day'],
  stock: [NORMAL_STOCK, 'Normal stock in a city of size 1'],
  recovery: [RULES.recovery, 'Share of normal stock made and used each day'],
  power: [RULES.pricePower, 'How strongly prices follow scarcity'],
  seed: [SCENARIO.seed, 'Change it for a different run'],
}

async function main() {
  const { values } = parseArgs({
    options: { help: { type: 'boolean' }, ...Object.fromEntries(Object.keys(OPTIONS).map((name) => [name, { type: 'string' }])) },
  })
  if (values.help) {
    for (const [name, [value, about]] of Object.entries(OPTIONS)) console.log(`--${name.padEnd(9)} ${about} (${value})`)
    return
  }
  const o = Object.fromEntries(Object.entries(OPTIONS).map(([name, [value]]) => [name, Number(values[name] ?? value)]))
  const invalid = Object.keys(o).find((name) => !Number.isFinite(o[name]) || o[name] < 0)
  if (invalid) throw new Error(`--${invalid} must be a number, 0 or more`)
  if (!Number.isInteger(o.days) || o.days < 42) throw new Error('--days must be a whole number, 42 or more')

  const r = runSimulation(await loadWorld(), {
    players: o.players, ships: o.ships, cargo: o.cargo, days: o.days, seed: o.seed, exchange: o.exchange > 0,
    eventChance: o.events, normalStock: o.stock, rules: { recovery: o.recovery, pricePower: o.power },
  })

  const percent = (n) => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`
  const line = (label, value) => console.log(`  ${label.padEnd(34)}${value}`)
  console.log(`\n${o.players} players with ${o.ships} ship(s) each, ${o.days} game days\n\nPrices`)
  line('Typical move in a game day', percent(r.dailyMove))
  line('Typical swing in a real day', percent(r.swingPerRealDay))
  line('Typical swing in a real week', percent(r.swingPerRealWeek))
  line('Largest 5% of weekly swings', `over ${percent(r.bigSwingPerRealWeek)}`)
  line('Usual range, times base price', r.priceRange.map((n) => n.toFixed(2)).join(' to '))
  line('Lowest and highest', `${r.lowest.toFixed(2)} and ${r.highest.toFixed(2)}`)
  line('Active events per city', r.eventsPerCity.toFixed(2))
  console.log('\nBest route for a full ship')
  line('Different best routes', r.routes.length)
  for (const { name, share } of r.routes.slice(0, 3)) line(percent(share) + ' of days', name)
  line('By item', r.routeItems.slice(0, 4).map((i) => `${i.name} ${percent(i.share)}`).join(', '))
  if (o.players > 0) {
    console.log('\nMiddle player, in gold and goods')
    line('After a real week', Math.round(r.worthAfterWeek))
    line('At the end', Math.round(r.worthAtEnd))
    line('Earned per game day, second half', r.incomeAtEnd.toFixed(1))
    line('Poorest and richest 10% at the end', r.worthSpread.map(Math.round).join(' and '))
  }
  if (r.exchange) printExchange(r.exchange, line)
}

/** What players bought, and what each template is worth. */
function printExchange(x, line) {
  console.log('\nThe Exchange, middle player at the end')
  line('Ships, and the most anyone has', `${x.ships}, ${x.mostShips}`)
  line('Buildings', x.buildings)
  line('Gold spent there', Math.round(x.spent))
  line('First purchase on day', x.firstBuy)
  line('Rerolls per player', x.rerolls.toFixed(1))
  line('Ships earn, per cargo space a day', x.earnedPerCargo.toFixed(2))
  console.log('\nTemplates at the season\'s average prices')
  console.log(`  ${'Name'.padEnd(18)}${'Price'.padStart(7)}${'A day'.padStart(8)}${'Pays back'.padStart(11)}${'Bought each'.padStart(13)}`)
  for (const t of x.templates) {
    const payback = Number.isFinite(t.payback) ? `${Math.round(t.payback)} days` : 'never'
    const name = t.shop ? `${t.name} *` : t.name
    console.log(`  ${name.padEnd(18)}${String(t.price).padStart(7)}${t.perDay.toFixed(1).padStart(8)}${payback.padStart(11)}${t.bought.toFixed(2).padStart(13)}`)
  }
  console.log('  * A shop. Its day is gold less the goods it takes, which would otherwise need shipping.')
}

main().catch((err) => {
  console.error(err.message)
  process.exitCode = 1
})
