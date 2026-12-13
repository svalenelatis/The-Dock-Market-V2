/** Every category that an item has, for choosing what a tag affects. */
export function categoriesOf(items) {
  return [...new Set(items.flatMap((i) => i.tags || []))].sort()
}

/** { goods: { Grain: 0.3 }, tags: { Food: -0.1 } } -> "Grain +0.3, all Food -0.1" */
export function describeEffects(effects) {
  const signed = (n) => (n > 0 ? `+${n}` : String(n))
  return [
    ...Object.entries(effects?.goods || {}).map(([name, n]) => `${name} ${signed(n)}`),
    ...Object.entries(effects?.tags || {}).map(([name, n]) => `all ${name} ${signed(n)}`),
  ].join(', ') || 'No effect on prices'
}

/** The form field for a tag's or price override's effects. */
export function effectsField(items) {
  return {
    name: 'effects',
    label: 'Effect on prices',
    type: 'effects',
    items: items.map((i) => i.name),
    categories: categoriesOf(items),
    help: 'For an item or a whole category. 0.1 raises the price by 9% of its base price, 1 by 90%. Negative numbers lower it. From -10 to 10.',
  }
}

/** How long a tag lasts, as form fields and as text. */
export const DURATION_FIELDS = [
  { name: 'is_permanent', label: 'Permanent', type: 'checkbox' },
  { name: 'days', label: 'Days it affects prices', type: 'number', step: 1, min: 1, max: 1000, showIf: (v) => !v.is_permanent },
]
export const describeDuration = (a) => (a.is_permanent ? 'permanent' : `until day ${a.expires_on_day}`)
