import { useId, useState } from 'react'
import { Button } from './ui'
import InlineValidationError from './InlineValidationError'

const INPUT = 'px-3 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500'

/**
 * How each type of field is kept while editing, and what it sends.
 * Text boxes keep what was typed and are only converted when the form is sent.
 */
const TYPES = {
  text: { edit: (v) => v ?? '', send: (v) => v.trim() },
  number: { edit: (v) => String(v ?? ''), send: Number },
  select: { edit: (v) => v ?? '', send: (v) => v || null },
  checkbox: { edit: Boolean, send: (v) => v },
  checkboxes: { edit: (v) => v ?? [], send: (v) => v },
  list: { edit: (v) => (v ?? []).join(', '), send: (v) => v.split(',').map((s) => s.trim()).filter(Boolean) },
  /** [{ item, quantity }] */
  recipe: {
    edit: (v) => (v ?? []).map(({ item, quantity }) => ({ key: item, amount: String(quantity) })),
    send: (rows) => rows.map(({ key, amount }) => ({ item: key, quantity: Number(amount) })),
  },
  /** { goods: { item: change }, tags: { category: change } } */
  effects: {
    edit: (v) => ['goods', 'tags'].flatMap((kind) => Object.entries(v?.[kind] ?? {}).map(([name, amount]) => ({ key: `${kind}:${name}`, amount: String(amount) }))),
    send: (rows) => {
      const effects = { goods: {}, tags: {} }
      for (const { key, amount } of rows) {
        const [kind, ...name] = key.split(':')
        effects[kind][name.join(':')] = Number(amount)
      }
      return effects
    },
  },
}
TYPES.textarea = TYPES.text
/** Anything, edited as JSON, for settings too nested for the other types */
TYPES.json = {
  edit: (v) => JSON.stringify(v ?? null, null, 2),
  send: (v) => {
    try {
      return JSON.parse(v)
    } catch (err) {
      throw new Error(`That isn't valid JSON: ${err.message}`)
    }
  },
}

/**
 * The form used throughout the admin panel.
 *
 * @param {object} props
 * @param {Array<object>} props.fields - { name, label, type = 'text', help, showIf: (values) => boolean, ...input attributes }
 *   select and checkboxes also take options: [{ value, label }]. A select with `none`, the label
 *   of an extra choice, can be left empty and then sends null. recipe takes items: [name].
 *   effects takes items and categories: [name].
 * @param {object} [props.initial] - Starting values by field name
 * @param {(values: object) => Promise<void>} props.onSubmit - Gets the fields that are shown, in their real types
 * @param {string} props.submitLabel
 * @param {boolean} [props.clears] - Empty the form after it is sent, for adding things
 * @param {() => void} [props.onCancel]
 * @param {boolean} [props.inline] - Put everything on one line
 * @param {string} [props.variant] - Of the submit button
 */
export default function AdminForm({ fields, initial = {}, onSubmit, submitLabel, clears = false, onCancel, inline = false, variant = 'primary' }) {
  const id = useId()
  const start = () => Object.fromEntries(fields.map((f) => [f.name, TYPES[f.type || 'text'].edit(initial[f.name])]))
  const [values, setValues] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const shown = fields.filter((f) => !f.showIf || f.showIf(values))

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await onSubmit(Object.fromEntries(shown.map((f) => [f.name, TYPES[f.type || 'text'].send(values[f.name])])))
      if (clears) setValues(start())
      setSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function change(name, value) {
    setSaved(false)
    setValues((v) => ({ ...v, [name]: value }))
  }

  return (
    <form onSubmit={submit} className={inline ? 'flex flex-wrap items-end gap-2' : 'max-w-xl space-y-3'}>
      {shown.map((field) => (
        <Field key={field.name} id={`${id}-${field.name}`} field={field} value={values[field.name]} onChange={(v) => change(field.name, v)} inline={inline} />
      ))}
      <div className="flex items-center gap-2">
        <Button type="submit" variant={variant} disabled={busy}>{busy ? 'Saving...' : submitLabel}</Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        {saved && <span className="text-sm text-green-700" role="status">Saved</span>}
      </div>
      <InlineValidationError error={error} />
    </form>
  )
}

function Field({ id, field, value, onChange, inline }) {
  const { name, label, type = 'text', help, showIf, options = [], none, items = [], categories = [], ...attributes } = field
  const common = { id, value, onChange: (e) => onChange(e.target.value), required: true, className: inline ? INPUT : `w-full ${INPUT}`, ...attributes }

  if (type === 'checkbox') {
    return (
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
    )
  }
  if (type === 'checkboxes' || type === 'recipe' || type === 'effects') {
    const groups = type === 'effects'
      ? [['Items', items.map((n) => [`goods:${n}`, n])], ['Categories', categories.map((n) => [`tags:${n}`, n])]]
      : [['Items', items.map((n) => [n, n])]]
    return (
      <fieldset>
        <legend className="text-sm font-medium text-gray-600">{label}</legend>
        {help && <p className="text-xs text-gray-500">{help}</p>}
        {type === 'checkboxes'
          ? <Checkboxes options={options} value={value} onChange={onChange} />
          : <Rows groups={groups} rows={value} onChange={onChange} step={type === 'effects' ? 'any' : 1} />}
      </fieldset>
    )
  }
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-600">{label}</label>
      {type === 'select' && (
        <select {...common} required={!none}>
          <option value="" disabled={!none}>{none ?? 'Choose...'}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
      {type === 'textarea' && <textarea rows={2} {...common} />}
      {type === 'json' && <textarea rows={12} spellCheck={false} {...common} className={`${common.className} font-mono text-xs`} />}
      {type === 'number' && <input type="number" step="any" {...common} />}
      {type === 'text' && <input type="text" {...common} />}
      {type === 'list' && <input type="text" {...common} required={false} />}
      {help && <p className="text-xs text-gray-500">{help}</p>}
    </div>
  )
}

function Checkboxes({ options, value, onChange }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-1 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={value.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
          />
          {o.label}
        </label>
      ))}
    </div>
  )
}

/** Rows of a choice and an amount. Each choice can be used once. */
function Rows({ groups, rows, onChange, step }) {
  const update = (index, change) => onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)))
  const known = new Set(groups.flatMap(([, choices]) => choices.map(([key]) => key)))

  return (
    <div className="mt-1 space-y-2">
      {rows.map((row, i) => {
        const taken = new Set(rows.filter((_, other) => other !== i).map((r) => r.key))
        return (
          <div key={i} className="flex items-center gap-2">
            <select aria-label={`Item ${i + 1}`} value={row.key} onChange={(e) => update(i, { key: e.target.value })} required className={INPUT}>
              <option value="" disabled>Choose...</option>
              {/* Keep a saved choice that no longer exists, so it is visible and can be changed */}
              {row.key && !known.has(row.key) && <option value={row.key}>{row.key.replace(/^(goods|tags):/, '')} (missing)</option>}
              {groups.map(([group, choices]) => choices.length > 0 && (
                <optgroup key={group} label={group}>
                  {choices.filter(([key]) => !taken.has(key)).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </optgroup>
              ))}
            </select>
            <input aria-label={`Amount ${i + 1}`} type="number" step={step} value={row.amount} onChange={(e) => update(i, { amount: e.target.value })} required className={`w-28 ${INPUT}`} />
            <Button onClick={() => onChange(rows.filter((_, other) => other !== i))} aria-label={`Remove ${i + 1}`}>Remove</Button>
          </div>
        )
      })}
      <Button onClick={() => onChange([...rows, { key: '', amount: '' }])}>Add</Button>
    </div>
  )
}
