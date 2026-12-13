/** Every category that an item has, for choosing what a tag affects. */
export function categoriesOf(items) {
  return [...new Set(items.flatMap((i) => i.tags || []))].sort()
}

const SIDES = [
  { name: 'supply', label: 'Effect on supply', help: 'How much the city makes. Less supply raises prices.' },
  { name: 'demand', label: 'Effect on demand', help: 'How much the city uses. More demand raises prices.' },
]

/** { supply: { goods: {}, tags: { Food: -0.1 } }, demand: { goods: { Tools: 0.3 }, tags: {} } } -> "Supply: all Food -0.1. Demand: Tools +0.3." */
export function describeEffects(effects) {
  const signed = (n) => (n > 0 ? `+${n}` : String(n))
  const sides = SIDES.map(({ name }) => {
    const { goods = {}, tags = {} } = effects?.[name] ?? {}
    const changes = [
      ...Object.entries(goods).map(([item, n]) => `${item} ${signed(n)}`),
      ...Object.entries(tags).map(([category, n]) => `all ${category} ${signed(n)}`),
    ]
    return changes.length > 0 && `${name === 'supply' ? 'Supply' : 'Demand'}: ${changes.join(', ')}.`
  })
  return sides.filter(Boolean).join(' ') || 'No effect'
}

/** The form fields for what a tag or market event does. Use withEffects() on what the form sends. */
export function effectsFields(items) {
  return SIDES.map((side) => ({
    ...side,
    type: 'effects',
    items: items.map((i) => i.name),
    categories: categoriesOf(items),
    help: `${side.help} For an item or a whole category. Normal is 1, so 0.1 adds 10% and -0.1 takes 10% away. From -10 to 10.`,
  }))
}

/** Puts the two fields together, as the backend expects them. */
export const withEffects = ({ supply, demand, ...values }) => ({ ...values, effects: { supply, demand } })

/** How long a tag lasts, as form fields and as text. */
export const DURATION_FIELDS = [
  { name: 'is_permanent', label: 'Permanent', type: 'checkbox' },
  { name: 'days', label: 'Days it lasts', type: 'number', step: 1, min: 1, max: 1000, showIf: (v) => !v.is_permanent },
]
export const describeDuration = (a) => (a.is_permanent ? 'permanent' : `until day ${a.expires_on_day}`)
