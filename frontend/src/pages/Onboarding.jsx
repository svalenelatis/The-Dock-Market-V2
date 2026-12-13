import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { usePlayer, useRefreshPlayer, useSetting } from '../hooks/useGameData'
import { apiCall } from '../lib/api'
import { formatGold } from '../lib/formatters'

/**
 * A new player names their ship, then sees what they were given.
 * More steps, such as a tutorial, can be added between the two.
 */
export default function Onboarding() {
  const { session } = useAuth()
  const { data: player } = usePlayer() // loaded by ProtectedRoute
  const refreshPlayer = useRefreshPlayer()
  const navigate = useNavigate()
  const [given, setGiven] = useState(null)

  async function start(shipName) {
    try {
      setGiven(await apiCall('/api/onboarding/complete', { method: 'POST', body: { ship_name: shipName }, token: session?.access_token }))
    } catch (err) {
      await refreshPlayer() // it may have worked the first time, in another tab or before a lost connection
      throw err
    }
  }

  async function finish() {
    await refreshPlayer() // or the dashboard would send them back here
    navigate('/dashboard', { replace: true })
  }

  if (player.onboarding_complete && !given) return <Navigate to="/dashboard" replace />
  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50 to-blue-100 flex items-center justify-center px-4">
      <div className="max-w-lg w-full">
        <div className="flex items-center justify-center mb-8 gap-2">
          <div className="h-2 rounded-full bg-blue-600 w-8" />
          <div className={`h-2 rounded-full transition-all ${given ? 'bg-blue-600 w-8' : 'bg-blue-200 w-6'}`} />
        </div>
        {given
          ? <Welcome given={given} homePort={player.home_port?.name} onFinish={finish} />
          : <NameShip homePort={player.home_port?.name} onStart={start} />}
      </div>
    </div>
  )
}

function NameShip({ homePort, onStart }) {
  const { data: start } = useSetting('starting_player_state')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (!name.trim()) {
      setError('Your ship needs a name, Captain!')
      return
    }
    setError('')
    setBusy(true)
    try {
      await onStart(name.trim())
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-lg p-8">
      <div className="text-center mb-6">
        <div className="text-4xl mb-3">⚓</div>
        <h1 className="text-2xl font-bold text-gray-800">Welcome to Dock Market</h1>
        <p className="text-gray-600 mt-2">Every captain needs a ship. Name yours to begin your trading journey.</p>
      </div>

      {start && (
        <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 mb-6">
          <h2 className="font-medium text-blue-800 mb-2">You start with</h2>
          <ul className="text-sm text-blue-700 space-y-1">
            <li>🚢 A ship with {start.first_ship.cargo_capacity} cargo space and speed {start.first_ship.speed}{homePort && `, docked at ${homePort}`}</li>
            <li>🏭 A factory, chosen at random</li>
            <li>💰 {formatGold(start.starting_gold)} gold</li>
          </ul>
        </div>
      )}

      <form onSubmit={submit}>
        <label htmlFor="ship-name" className="block text-sm font-medium text-gray-700 mb-1">Ship Name</label>
        <input
          id="ship-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. The Sea Wanderer"
          maxLength={50}
          className="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition mb-1"
          autoFocus
          disabled={busy}
        />
        <p className="text-xs text-gray-400 mb-4">{name.trim().length}/50 characters</p>
        {error && <p className="text-red-600 text-sm mb-4" role="alert">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full py-3 px-4 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          {busy ? 'Setting sail...' : 'Christen Your Ship'}
        </button>
      </form>
    </div>
  )
}

function Welcome({ given: { ship, factory, gold }, homePort, onFinish }) {
  const list = (items) => items.map(({ item, quantity }) => `${quantity} ${item}`).join(' and ')
  const inputs = factory.input_requirements
  return (
    <div className="bg-white rounded-xl shadow-lg p-8 text-center">
      <div className="text-5xl mb-4">🚢</div>
      <h1 className="text-2xl font-bold text-gray-800 mb-2">Welcome Aboard, Captain!</h1>
      <p className="text-gray-600 mb-6">
        The <strong>{ship.name}</strong> is ready to set sail{homePort && ` from ${homePort}`}. Time to start trading!
      </p>
      <div className="bg-green-50 border border-green-100 rounded-lg p-4 mb-6 text-left">
        <h2 className="font-medium text-green-800 mb-2">What you have</h2>
        <ul className="text-sm text-green-700 space-y-1">
          <li>🚢 <strong>{ship.name}</strong>: {ship.cargo_capacity} cargo space, speed {ship.speed}</li>
          <li>
            🏭 <strong>{factory.factory_type} Factory</strong>: makes {list([factory.output_production])} a day
            {inputs.length > 0 && `, using ${list(inputs)}`}
          </li>
          <li>💰 <strong>{formatGold(gold)} gold</strong></li>
        </ul>
      </div>
      <button onClick={onFinish} className="w-full py-3 px-4 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 transition">
        Enter Dock Market
      </button>
    </div>
  )
}
