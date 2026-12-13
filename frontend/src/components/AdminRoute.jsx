import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useAdminRole } from '../hooks/useAdminRole'
import { Spinner } from './Loaded'

/**
 * Shows its children to admins only. Signed-out users go to /auth, and players to
 * /dashboard. The backend checks every admin request again.
 */
export default function AdminRoute({ children }) {
  const { user } = useAuth()
  const { role, loading, error } = useAdminRole()

  if (loading) return <Spinner />
  if (!user) return <Navigate to="/auth" replace />
  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="bg-red-50 border border-red-200 text-red-700 p-6 rounded-lg max-w-md text-center" role="alert">
          <p className="text-sm">Could not check whether you are an admin. Please try again later.</p>
        </div>
      </div>
    )
  }
  return role ? children : <Navigate to="/dashboard" replace />
}
