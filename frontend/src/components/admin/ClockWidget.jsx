import { useState, useEffect, useCallback } from 'react'
import { apiCall } from '../../lib/api'
import { formatDuration, secondsUntilNextDay } from '../../lib/gameClock'

const POLL_MS = 15000
const STATUS_COLORS = { done: 'text-green-700', failed: 'text-red-700', interrupted: 'text-red-700' }

/**
 * Game clock controls: the current day and time left, pause and resume, running
 * the next day now, day length, and what happened on the current day.
 *
 * @param {{ token: string }} props
 */
export default function ClockWidget({ token }) {
  const [clock, setClock] = useState(null)
  const [steps, setSteps] = useState([])
  const [minutes, setMinutes] = useState('') // '' means unchanged
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    try {
      const data = await apiCall('/api/admin/clock', { token })
      setClock(data.clock)
      setSteps(data.steps)
    } catch (err) {
      setError(err.message)
    }
  }, [token])

  useEffect(() => {
    load()
    const poll = setInterval(load, POLL_MS)
    const countdown = setInterval(() => tick((n) => n + 1), 1000)
    return () => {
      clearInterval(poll)
      clearInterval(countdown)
    }
  }, [load])

  async function send(path, method, body) {
    setBusy(true)
    setError(null)
    try {
      const data = await apiCall(`/api/admin/clock/${path}`, { method, body, token })
      setClock(data.clock)
      if (data.steps) setSteps(data.steps)
      if (path === 'day-length') setMinutes('')
    } catch (err) {
      setError(err.message)
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (!clock) return <p className="text-sm text-gray-500">{error || 'Loading the game clock...'}</p>

  const paused = !clock.next_day_at
  const button = 'px-4 py-2 text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed transition'

  return (
    <div className="space-y-4">
      <p className="text-gray-700">
        <span className="text-2xl font-bold">Day {clock.current_day}</span>
        <span className="ml-3 text-sm">
          {paused ? 'Paused, with ' : 'Next day in '}
          {formatDuration(secondsUntilNextDay(clock))}
          {paused && ' left in the day'}
        </span>
      </p>

      <div className="flex flex-wrap gap-3">
        <button
          onClick={() => send(paused ? 'resume' : 'pause', 'POST')}
          disabled={busy}
          className={`${button} bg-gray-200 text-gray-800 hover:bg-gray-300`}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          onClick={() => send('run-day', 'POST', { day: clock.current_day })}
          disabled={busy}
          className={`${button} bg-blue-600 text-white hover:bg-blue-700`}
        >
          {busy ? 'Working...' : `Start day ${clock.current_day + 1} now`}
        </button>
      </div>

      <form
        className="flex flex-wrap items-center gap-2 text-sm text-gray-700"
        onSubmit={(e) => {
          e.preventDefault()
          send('day-length', 'PUT', { minutes: Number(minutes) })
        }}
      >
        <label htmlFor="day-length">Day length (minutes)</label>
        <input
          id="day-length"
          type="number"
          min={1}
          max={43200}
          step={1}
          value={minutes === '' ? clock.day_length_minutes : minutes}
          onChange={(e) => setMinutes(e.target.value)}
          className="w-28 px-3 py-2 border border-gray-300 rounded-md"
        />
        <button type="submit" disabled={busy || minutes === ''} className={`${button} bg-gray-200 text-gray-800 hover:bg-gray-300`}>
          Save
        </button>
        <span className="text-gray-500">1440 minutes is one real day</span>
      </form>

      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}

      {steps.length > 0 && (
        <div className="rounded-md bg-gray-50 border border-gray-200 p-4 text-sm">
          <h4 className="font-semibold text-gray-700 mb-2">What ran at the start of day {clock.current_day}</h4>
          <ul className="space-y-1 text-gray-600">
            {steps.map((s) => (
              <li key={s.step}>
                <span className="font-medium capitalize">{s.step}</span>{' '}
                <span className={STATUS_COLORS[s.status]}>{s.status}</span>
                {s.result && <span>: {describe(s.result)}</span>}
                {s.result?.errors?.map((message, i) => <p key={i} className="text-red-700">{message}</p>)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** { itemsUpdated: 252, tagsAdded: 1 } -> "items updated 252, tags added 1" */
function describe(result) {
  return Object.entries(result)
    .filter(([, value]) => typeof value === 'number')
    .map(([key, value]) => `${key.replace(/([A-Z])/g, ' $1').toLowerCase()} ${value}`)
    .join(', ')
}
