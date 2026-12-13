/**
 * Turning game days into real time. `clock` is a row of the game_clock table:
 * { current_day, day_length_minutes, next_day_at, seconds_left }
 */

/**
 * When a future game day starts, if the day length doesn't change.
 * @returns {Date|null} Null if the clock is paused or the day has already started
 */
export function dayStartsAt(clock, day) {
  if (!clock.next_day_at || day <= clock.current_day) return null
  const daysAfterNext = day - clock.current_day - 1
  return new Date(new Date(clock.next_day_at).getTime() + daysAfterNext * clock.day_length_minutes * 60000)
}

/** e.g. "Day 14 (about Dec 15, 3:00 PM)", or just "Day 14" if the time isn't known. */
export function formatArrival(clock, day) {
  const at = dayStartsAt(clock, day)
  if (!at) return `Day ${day}`
  return `Day ${day} (about ${at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`
}

/** Seconds until the next day, never below 0. */
export function secondsUntilNextDay(clock, now = Date.now()) {
  if (!clock.next_day_at) return clock.seconds_left
  return Math.max(0, Math.round((new Date(clock.next_day_at).getTime() - now) / 1000))
}

/** e.g. "2d 3h", "3h 20m", "4m 10s" */
export function formatDuration(seconds) {
  const parts = [
    [Math.floor(seconds / 86400), 'd'],
    [Math.floor(seconds / 3600) % 24, 'h'],
    [Math.floor(seconds / 60) % 60, 'm'],
    [seconds % 60, 's'],
  ]
  const first = parts.findIndex(([value]) => value > 0)
  if (first === -1) return '0s'
  return parts.slice(first, first + 2).filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(' ')
}
