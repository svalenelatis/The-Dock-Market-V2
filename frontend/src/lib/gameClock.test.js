import { describe, it, expect } from 'vitest'
import { dayStartsAt, formatArrival, formatDuration, secondsUntilNextDay } from './gameClock'

const running = { current_day: 5, day_length_minutes: 60, next_day_at: '2030-01-01T12:00:00Z', seconds_left: null }
const paused = { current_day: 5, day_length_minutes: 60, next_day_at: null, seconds_left: 90 }

describe('gameClock', () => {
  it('works out when a day starts', () => {
    expect(dayStartsAt(running, 6).toISOString()).toBe('2030-01-01T12:00:00.000Z')
    expect(dayStartsAt(running, 8).toISOString()).toBe('2030-01-01T14:00:00.000Z')
    expect(dayStartsAt(running, 5)).toBeNull()
    expect(dayStartsAt(paused, 8)).toBeNull()
  })

  it('shows the day, with a time only when there is one', () => {
    expect(formatArrival(running, 6)).toMatch(/^Day 6 \(about .+\)$/)
    expect(formatArrival(running, 3)).toBe('Day 3')
    expect(formatArrival(paused, 6)).toBe('Day 6')
  })

  it('counts down, and stands still while paused', () => {
    const noon = Date.parse('2030-01-01T12:00:00Z')
    expect(secondsUntilNextDay(running, noon - 30000)).toBe(30)
    expect(secondsUntilNextDay(running, noon + 30000)).toBe(0)
    expect(secondsUntilNextDay(paused, noon)).toBe(90)
  })

  it('shortens durations to two units', () => {
    expect([0, 59, 250, 3600, 12000, 183600].map(formatDuration)).toEqual(['0s', '59s', '4m 10s', '1h', '3h 20m', '2d 3h'])
  })
})
