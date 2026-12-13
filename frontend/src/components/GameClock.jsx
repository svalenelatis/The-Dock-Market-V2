import { useEffect, useState } from 'react'
import { useGameClock } from '../hooks/useGameData'
import { formatDuration, secondsUntilNextDay } from '../lib/gameClock'

/** The current day and the time left in it, for the nav bar. */
export default function GameClock() {
  const { data: clock } = useGameClock()
  const [, tick] = useState(0)

  useEffect(() => {
    const countdown = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(countdown)
  }, [])

  if (!clock) return null
  const seconds = secondsUntilNextDay(clock)
  const next = !clock.next_day_at ? 'paused' : seconds > 0 ? `next in ${formatDuration(seconds)}` : 'next day starting'
  return (
    <span className="text-sm text-gray-600 whitespace-nowrap">
      <strong>Day {clock.current_day}</strong> · {next}
    </span>
  )
}
