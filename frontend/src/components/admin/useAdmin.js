import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../contexts/AuthContext'
import { apiCall } from '../../lib/api'

/**
 * A function that calls an admin route: api('/items', { method: 'POST', body }).
 * It stays the same when the token refreshes, so open forms aren't reset. After a
 * change, the player pages and the nav bar clock reload what they show.
 */
export function useAdminApi() {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const token = useRef(null)
  token.current = session?.access_token
  return useCallback(async (path, options = {}) => {
    const result = await apiCall(`/api/admin${path}`, { ...options, token: token.current })
    if (options.method && options.method !== 'GET') queryClient.invalidateQueries()
    return result
  }, [queryClient])
}

/**
 * Load an admin route. Call reload() after every change, instead of patching the
 * data with a response that may be incomplete.
 * @param {string|null} path - null loads nothing
 * @returns {{ data: any, error: string|null, reload: () => Promise<void> }}
 */
export function useAdminData(path) {
  const api = useAdminApi()
  const [state, setState] = useState({ path: null, data: null, error: null })
  const latest = useRef(0)

  const reload = useCallback(async () => {
    if (!path) return
    const request = ++latest.current
    const isLatest = () => request === latest.current
    try {
      const data = await api(path)
      if (isLatest()) setState({ path, data, error: null })
    } catch (err) {
      if (isLatest()) setState((s) => ({ path, data: s.path === path ? s.data : null, error: err.message }))
    }
  }, [api, path])

  useEffect(() => {
    reload()
    // Ignore the answer to this request: the counter is meant to be read when the cleanup runs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { latest.current++ }
  }, [reload])

  const { data, error } = state.path === path ? state : { data: null, error: null }
  return { data, error, reload }
}
