import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import supabase from '../lib/supabase'

/**
 * The signed-in user's admin role. This only decides what to show: the backend
 * checks every admin request again.
 * @returns {{ role: 'admin'|'super_admin'|null, loading: boolean, error: string|null }}
 */
export function useAdminRole() {
  const { user, loading: authLoading } = useAuth()
  const { data, error, isLoading } = useQuery({
    queryKey: ['adminRole', user?.id],
    queryFn: async () => {
      const { data: row, error: failure } = await supabase.from('admin_users').select('role').eq('id', user.id).maybeSingle()
      if (failure) throw new Error(failure.message)
      return row?.role ?? null
    },
    enabled: Boolean(user),
  })
  return { role: data ?? null, loading: authLoading || isLoading, error: data === undefined && error ? error.message : null }
}
