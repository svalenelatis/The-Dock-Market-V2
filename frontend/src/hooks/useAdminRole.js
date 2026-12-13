import { useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import supabase from '../lib/supabase'

/**
 * The signed-in user's admin role. This only decides what to show: the backend
 * checks every admin request again.
 * @returns {{ role: 'admin'|'super_admin'|null, loading: boolean, error: string|null }}
 */
export function useAdminRole() {
  const { user, loading: authLoading } = useAuth()
  const userId = user?.id // not the user object, which changes when the token refreshes
  const [state, setState] = useState({ userId: undefined, role: null, error: null })

  useEffect(() => {
    if (authLoading || !userId) return
    let current = true
    supabase.from('admin_users').select('role').eq('id', userId).maybeSingle().then(
      ({ data, error }) => current && setState({ userId, role: data?.role ?? null, error: error?.message ?? null }),
      (err) => current && setState({ userId, role: null, error: err.message })
    )
    return () => { current = false }
  }, [userId, authLoading])

  if (authLoading) return { role: null, loading: true, error: null }
  if (!userId) return { role: null, loading: false, error: null }
  if (state.userId !== userId) return { role: null, loading: true, error: null }
  return { role: state.role, loading: false, error: state.error }
}
