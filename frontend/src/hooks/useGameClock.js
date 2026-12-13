import { useState, useEffect, useCallback } from 'react'
import supabase from '../lib/supabase'

/**
 * The game clock: current day and when the next one starts (public data).
 * See lib/gameClock.js for turning it into times.
 *
 * @returns {{ data: object|null, loading: boolean, error: string|null, refetch: () => void }}
 */
export function useGameClock() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const refetch = useCallback(async () => {
    const { data: clock, error: fetchError } = await supabase.from('game_clock').select('*').single()
    if (fetchError) setError(fetchError.message)
    else setData(clock)
    setLoading(false)
  }, [])

  useEffect(() => {
    refetch()
  }, [refetch])

  return { data, loading, error, refetch }
}
