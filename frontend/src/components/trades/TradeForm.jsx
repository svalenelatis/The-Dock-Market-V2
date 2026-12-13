import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useRefreshPlayer, useTravelTime } from '../../hooks/useGameData'
import { apiCall } from '../../lib/api'
import { listCargo } from '../../lib/cargo'
import { formatGold } from '../../lib/formatters'
import { formatArrival } from '../../lib/gameClock'
import { previewTrade } from '../../lib/tradePlan'
import { readDraft, saveDraft } from './draft'

const INPUT = 'px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500'
const NO_ACTION = { type: 'buy', itemName: '', amount: '1' }

/**
 * The form for sending a ship: choose a docked ship and a city, then list what to
 * buy and sell in order. lib/tradePlan.js works out what that would do.
 */
export default function TradeForm({ player, ships, cargoByShip, cities, pricesByCity, maxActions, clock, onClose }) {
  const { session } = useAuth()
  const refreshPlayer = useRefreshPlayer()
  const [draft, setDraft] = useState(() => readDraft() ?? { shipId: '', cityId: '', actions: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => saveDraft(draft), [draft])

  // The ship may have sailed, or the city been retired, since the draft was written
  const docked = ships.filter((s) => s.status === 'READY')
  const ship = docked.find((s) => s.id === draft.shipId)
  const city = cities.find((c) => c.id === draft.cityId)
  const actions = ship && city ? draft.actions : []

  const travel = useTravelTime(ship?.id, city?.id)
  const prices = pricesByCity[city?.id] ?? []
  const plan = previewTrade(actions, {
    cargo: cargoByShip[ship?.id] ?? {},
    capacity: ship?.cargo_capacity ?? 0,
    gold: player.gold,
    prices,
  })

  async function send() {
    setBusy(true)
    setError(null)
    try {
      await apiCall('/api/transactions', {
        method: 'POST',
        token: session?.access_token,
        body: { shipId: ship.id, targetCityId: city.id, actions },
      })
      refreshPlayer()
      onClose()
    } catch (err) {
      refreshPlayer() // what the form shows may be out of date
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white rounded-lg shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-6 m-4 space-y-4"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-form-title"
      >
        <div className="flex items-center justify-between">
          <h2 id="trade-form-title" className="text-lg font-bold text-gray-800">New Transaction</h2>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>

        <p className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
          <strong>Prices are estimates.</strong> They change every day, and your ship trades at the prices it finds on arrival.
        </p>

        <div>
          <label htmlFor="trade-ship" className="block text-sm font-medium text-gray-700 mb-1">Ship</label>
          <select
            id="trade-ship"
            value={ship?.id ?? ''}
            onChange={(e) => setDraft({ ...draft, shipId: e.target.value, actions: [] })}
            disabled={docked.length === 0}
            className={`w-full ${INPUT}`}
          >
            <option value="">Select a ship</option>
            {docked.map((s) => <option key={s.id} value={s.id}>{s.name} (Cargo space: {s.cargo_capacity})</option>)}
          </select>
          {docked.length === 0 && (
            <p className="text-sm text-gray-500 mt-1">
              {ships.length === 0 ? "You don't have a ship." : 'All your ships are at sea. You can send one when it gets home.'}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="trade-city" className="block text-sm font-medium text-gray-700 mb-1">Destination City</label>
          <select
            id="trade-city"
            value={city?.id ?? ''}
            onChange={(e) => setDraft({ ...draft, cityId: e.target.value, actions: [] })}
            className={`w-full ${INPUT}`}
          >
            <option value="">Select a city</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {travel.data && (
            <p className="text-xs text-gray-500 mt-1">
              {travel.data.days} day{travel.data.days !== 1 && 's'} each way · arrives {formatArrival(clock, travel.data.arrivesOnDay)}
            </p>
          )}
          {travel.isError && <p className="text-xs text-red-600 mt-1">Could not work out the travel time: {travel.error.message}</p>}
        </div>

        {ship && <Hold plan={plan} capacity={ship.cargo_capacity} changed={actions.length > 0} />}
        {actions.length > 0 && (
          <ActionList
            actions={actions}
            plan={plan}
            maxActions={maxActions}
            onRemove={(index) => setDraft({ ...draft, actions: actions.filter((_, i) => i !== index) })}
          />
        )}
        {ship && city && (actions.length < maxActions
          ? <AddAction plan={plan} prices={prices} onAdd={(action) => setDraft({ ...draft, actions: [...actions, action] })} />
          : <p className="text-sm text-gray-500">A trade can have at most {maxActions} actions.</p>)}

        {error && <p className="p-3 bg-red-50 border border-red-200 text-red-700 rounded text-sm" role="alert">{error}</p>}
        <button
          onClick={send}
          disabled={busy || actions.length === 0 || actions.length > maxActions || !plan.valid}
          className="w-full py-2 px-4 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          {busy ? 'Sending...' : ship ? `Send ${ship.name}` : 'Send ship'}
        </button>
      </div>
    </div>
  )
}

/** What the ship holds, after the actions so far. */
function Hold({ plan, capacity, changed }) {
  const items = listCargo(plan.cargo)
  return (
    <div className="p-3 bg-gray-50 rounded text-sm">
      <p className="flex justify-between text-gray-600">
        <span>{changed ? 'Cargo after trading' : 'Cargo'}</span>
        <span className="font-medium">{capacity - plan.space} / {capacity}</span>
      </p>
      <div className="flex flex-wrap gap-2 mt-2">
        {items.length === 0 && <span className="text-gray-400 text-xs italic">Empty</span>}
        {items.map(([name, quantity]) => (
          <span key={name} className="text-xs bg-white border rounded px-2 py-1 text-gray-700">{name} x{quantity}</span>
        ))}
      </div>
    </div>
  )
}

function ActionList({ actions, plan, maxActions, onRemove }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-gray-600 mb-2">Actions ({actions.length} of {maxActions})</h3>
      <ol className="space-y-2">
        {actions.map((action, i) => {
          const { value, problem } = plan.lines[i]
          const buying = action.type === 'buy'
          return (
            <li key={i} className="flex items-center gap-2 bg-gray-50 rounded px-3 py-2 text-sm">
              <span className={`text-xs px-2 py-0.5 rounded font-medium ${buying ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'}`}>
                {action.type}
              </span>
              <span className="text-gray-800">{action.itemName} x{action.quantity}</span>
              {problem && <span className="text-xs text-red-600">{problem}</span>}
              <span className={`ml-auto text-xs font-medium ${buying ? 'text-red-600' : 'text-green-600'}`}>
                {value !== null && `${buying ? '−' : '+'}${formatGold(value)} gold`}
              </span>
              <button onClick={() => onRemove(i)} aria-label={`Remove action ${i + 1}`} className="text-red-400 hover:text-red-600 font-medium">✕</button>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 pt-3 border-t border-gray-200 flex justify-between text-sm font-medium">
        {plan.cost > 0 && <span className="text-red-600">Est. cost: −{formatGold(plan.cost)} gold</span>}
        {plan.revenue > 0 && <span className="ml-auto text-green-600">Est. revenue: +{formatGold(plan.revenue)} gold</span>}
      </p>
      <p className="mt-1 text-xs text-gray-500">At today's prices. Buying raises a price as you go and selling lowers it, so large orders do a little worse.</p>
      {plan.short && (
        <p className="mt-3 p-3 bg-yellow-50 border border-yellow-200 text-yellow-800 rounded text-sm" role="status">
          At today's prices you can't afford all of this. Your ship will buy as much as it can.
        </p>
      )}
    </div>
  )
}

/** A button that opens the fields for one action. Submitting adds it to the list and closes them. */
function AddAction({ plan, prices, onAdd }) {
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState(NO_ACTION)
  const { type, itemName, amount } = action
  const buying = type === 'buy'

  // Items that are retired, or that only another city sells, can be sold but not bought
  const choices = prices.filter((p) => (buying ? p.active : plan.cargo[p.itemName] > 0))
  const listing = choices.find((p) => p.itemName === itemName)
  const most = buying ? Math.max(plan.space, 0) : plan.cargo[itemName] ?? 0
  const quantity = Number(amount)
  const ok = listing && Number.isInteger(quantity) && quantity >= 1 && quantity <= most

  let hint = listing && `${most} aboard`
  if (buying) hint = `Room for ${most} more`
  else if (choices.length === 0) hint = 'Nothing aboard to sell'

  function close() {
    setAction(NO_ACTION)
    setOpen(false)
  }

  function submit(e) {
    e.preventDefault()
    if (!ok) return
    onAdd({ type, itemName, quantity })
    close()
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full py-2 px-3 border border-dashed border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 transition"
      >
        + Add Action
      </button>
    )
  }

  return (
    <form onSubmit={submit} noValidate className="p-4 border border-dashed border-gray-300 rounded-lg space-y-3">
      <div className="grid grid-cols-3 gap-2 text-sm">
        <select aria-label="Buy or sell" autoFocus value={type} onChange={(e) => setAction({ ...NO_ACTION, type: e.target.value })} className={INPUT}>
          <option value="buy">Buy</option>
          <option value="sell">Sell</option>
        </select>
        <select aria-label="Item" value={listing ? itemName : ''} onChange={(e) => setAction({ ...action, itemName: e.target.value })} className={INPUT}>
          <option value="">Item...</option>
          {choices.map((p) => (
            <option key={p.itemName} value={p.itemName}>
              {p.itemName} ({buying ? `${formatGold(p.price)} each` : `have ${plan.cargo[p.itemName]}`})
            </option>
          ))}
        </select>
        <div className="flex gap-1">
          <input
            aria-label="Quantity"
            type="number"
            min={1}
            step={1}
            value={amount}
            onChange={(e) => setAction({ ...action, amount: e.target.value })}
            className={`w-full min-w-0 ${INPUT}`}
          />
          <button
            type="button"
            onClick={() => setAction({ ...action, amount: String(most) })}
            disabled={!listing || most < 1}
            className="px-2 bg-gray-200 text-gray-700 text-xs font-medium rounded-md hover:bg-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            Max
          </button>
        </div>
      </div>
      <p className="flex justify-between text-xs text-gray-500">
        <span className={listing && quantity > most ? 'text-red-600' : ''}>{hint}</span>
        {ok && <span>about {formatGold(listing.price * quantity)} gold</span>}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={close}
          className="py-2 px-3 bg-gray-200 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-300 transition"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ok}
          className="flex-1 py-2 px-3 bg-gray-700 text-white text-sm font-medium rounded-md hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          Submit Action
        </button>
      </div>
    </form>
  )
}
