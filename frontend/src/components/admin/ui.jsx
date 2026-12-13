import { useState } from 'react'
import ConfirmDialog from '../ConfirmDialog'
import InlineValidationError from './InlineValidationError'

const VARIANTS = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700',
  plain: 'bg-gray-200 text-gray-800 hover:bg-gray-300',
  danger: 'bg-red-600 text-white hover:bg-red-700',
}

export function Button({ variant = 'plain', type = 'button', ...props }) {
  return (
    <button
      type={type}
      className={`px-3 py-1.5 text-sm font-medium rounded-md transition disabled:opacity-50 disabled:cursor-not-allowed ${VARIANTS[variant]}`}
      {...props}
    />
  )
}

/**
 * A button that does something on the server, after asking if `confirm` is set.
 * @param {{ onAction: () => Promise<void>, confirm?: { title: string, message: string }, variant?: string, children: string }} props
 */
export function ActionButton({ onAction, confirm, variant, children, ...props }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function run() {
    setAsking(false)
    setBusy(true)
    setError(null)
    try {
      await onAction()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-block">
      <Button variant={variant} disabled={busy} onClick={confirm ? () => setAsking(true) : run} {...props}>
        {busy ? 'Working...' : children}
      </Button>
      {confirm && (
        <ConfirmDialog isOpen={asking} {...confirm} confirmLabel={children} onConfirm={run} onCancel={() => setAsking(false)} />
      )}
      <InlineValidationError error={error} />
    </span>
  )
}

/** A button that opens a form. Pass a function that takes close(). */
export function Opens({ label, variant, children }) {
  const [open, setOpen] = useState(false)
  if (!open) return <Button variant={variant} onClick={() => setOpen(true)}>{label}</Button>
  return (
    <div className="basis-full rounded-md border border-gray-200 bg-gray-50 p-4">
      <h4 className="mb-3 text-sm font-semibold text-gray-700">{label}</h4>
      {children(() => setOpen(false))}
    </div>
  )
}

export function Panel({ title, help, children }) {
  return (
    <section className="mb-8">
      <h3 className="text-lg font-semibold text-gray-700">{title}</h3>
      {help && <p className="mt-1 text-sm text-gray-500">{help}</p>}
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  )
}

/** The red section at the end of a page, for actions that affect a whole player or the whole game. Holds DangerActions. */
export function DangerZone({ children }) {
  return (
    <section className="mb-8" aria-label="Danger zone">
      <h3 className="text-lg font-semibold text-red-700">Danger zone</h3>
      <div className="mt-3 divide-y divide-red-200 rounded-md border border-red-300 bg-red-50">{children}</div>
    </section>
  )
}

/** One action in a DangerZone: what it does, with its button beside it. */
export function DangerAction({ title, help, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0 flex-1 basis-64 text-sm">
        <p className="font-semibold text-gray-800">{title}</p>
        <p className="text-gray-600">{help}</p>
      </div>
      {children}
    </div>
  )
}

/** One thing in a list, with its buttons below it. */
export function Card({ title, badges = [], actions, children }) {
  return (
    <div className="rounded-md border border-gray-200 p-4 text-sm text-gray-600" role="group" aria-label={title}>
      <p className="mb-1">
        <span className="font-semibold text-gray-800">{title}</span>
        {badges.filter(Boolean).map((text) => (
          <span key={text} className="ml-2 rounded-full bg-yellow-100 px-2 py-0.5 text-xs text-yellow-800">{text}</span>
        ))}
      </p>
      {children}
      {actions && <div className="mt-3 flex flex-wrap items-start gap-2">{actions}</div>}
    </div>
  )
}

/** Shown until every useAdminData() result has loaded. Returns null once they have. */
export function Waiting({ on }) {
  const error = on.find((result) => result.error)?.error
  if (error) return <InlineValidationError error={error} />
  return on.every((result) => result.data) ? null : <p className="text-sm text-gray-500">Loading...</p>
}

/** Retire an item, city or tag, or bring it back. */
export function RetireButton({ active, message, onChange }) {
  if (!active) return <ActionButton onAction={() => onChange(true)}>Bring back</ActionButton>
  return <ActionButton variant="danger" confirm={{ title: 'Retire this?', message }} onAction={() => onChange(false)}>Retire</ActionButton>
}
