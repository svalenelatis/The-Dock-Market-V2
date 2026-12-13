import { useState } from 'react'
import { PLAYER } from '../../lib/cargo'

/**
 * Asks how many of an item to move, and where.
 * @param {object} props
 * @param {number} props.available - How many there are to move
 * @param {(to: string) => number} props.room - How many fit in a place
 * @param {(quantity: number, to: string) => void} props.onMove
 */
export default function TransferDialog({ item, from, available, ships, room, busy, onMove, onClose }) {
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('1')

  const places = [
    ...(from === PLAYER ? [] : [{ id: PLAYER, label: 'Personal Inventory' }]),
    ...ships
      .filter((s) => s.status === 'READY' && s.id !== from)
      .map((s) => ({ id: s.id, label: `${s.name} (${room(s.id) > 0 ? `room for ${room(s.id)}` : 'full'})` })),
  ]
  const most = to ? Math.min(available, room(to)) : available
  const quantity = Number(amount)
  const ok = to && Number.isInteger(quantity) && quantity >= 1 && quantity <= most
  const plain = 'flex-1 px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition'

  function submit(e) {
    e.preventDefault()
    if (ok && !busy) onMove(quantity, to)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-xl shadow-2xl p-6 w-full max-w-sm mx-4"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        role="dialog"
        aria-modal="true"
        aria-label={`Move ${item}`}
      >
        <h3 className="text-lg font-bold text-gray-800 mb-1">Move {item}</h3>
        <p className="text-sm text-gray-500 mb-4">{available} available</p>

        {places.length === 0 ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-gray-700">
              {ships.length === 0 ? "You don't have a ship to load." : 'All your ships are at sea. You can load one when it gets home.'}
            </p>
            <button type="button" autoFocus onClick={onClose} className={plain}>Close</button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            <div>
              <label htmlFor="transfer-to" className="block text-sm font-medium text-gray-700 mb-1">Move to</label>
              <select id="transfer-to" autoFocus value={to} onChange={(e) => setTo(e.target.value)} className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
                <option value="">Select destination…</option>
                {places.map((p) => <option key={p.id} value={p.id} disabled={room(p.id) === 0}>{p.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="transfer-quantity" className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
              <div className="flex items-center gap-3">
                <input
                  aria-label="Quantity slider"
                  type="range"
                  min={1}
                  max={Math.max(most, 1)}
                  value={quantity || 1}
                  onChange={(e) => setAmount(e.target.value)}
                  className="flex-1"
                />
                <input
                  id="transfer-quantity"
                  type="number"
                  min={1}
                  step={1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-20 text-center border border-gray-300 rounded px-2 py-1 text-sm"
                />
              </div>
              {quantity > most && (
                <p className="mt-1 text-sm text-red-600" role="alert">{most < available ? `Only ${most} will fit there` : `You only have ${most}`}</p>
              )}
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={onClose} className={plain}>Cancel</button>
              <button
                type="submit"
                disabled={!ok || busy}
                className="flex-1 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
              >
                Move
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
