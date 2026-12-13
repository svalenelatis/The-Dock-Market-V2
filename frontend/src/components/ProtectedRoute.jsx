import { useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { usePlayer, useRefreshPlayer } from '../hooks/useGameData'
import { apiCall } from '../lib/api'
import Loaded, { Spinner } from './Loaded'

/**
 * Shows its children to signed-in players. Others go to /auth, and players who
 * haven't finished onboarding go to /onboarding. An account without a player
 * gets one.
 *
 * @param {{ children: import('react').ReactNode, onboarding?: boolean }} props
 *   onboarding: this is the onboarding page, so let new players in. It sends
 *   everyone else away itself, because it still has a page to show them afterwards.
 */
export default function ProtectedRoute({ children, onboarding = false }) {
  const { session, loading } = useAuth()
  const player = usePlayer()

  if (loading) return <Spinner />
  if (!session) return <Navigate to="/auth" replace />
  return (
    <Loaded queries={[player]}>
      {() => {
        if (!player.data) return <NoPlayer />
        if (!player.data.onboarding_complete && !onboarding) return <Navigate to="/onboarding" replace />
        return (
          <>
            {player.data.archived && (
              <p className="bg-yellow-50 border-b border-yellow-200 px-4 py-3 text-center text-sm text-yellow-800" role="status">
                This account is archived. You can look around, but you can't trade or move cargo.
              </p>
            )}
            {children}
          </>
        )
      }}
    </Loaded>
  )
}

/**
 * An account with no player, such as one an admin deleted. It gets a new player,
 * who then goes through onboarding.
 */
function NoPlayer() {
  const { user, session, signOut } = useAuth()
  const refreshPlayer = useRefreshPlayer()
  const [error, setError] = useState(null)
  const asked = useRef(false)

  useEffect(() => {
    if (asked.current) return
    asked.current = true
    apiCall('/api/onboarding/start', { method: 'POST', token: session?.access_token })
      .then(refreshPlayer)
      .catch((err) => setError(err.message))
  }, [session, refreshPlayer])

  if (!error) return <Spinner />
  return (
    <main className="max-w-md mx-auto px-4 py-16 text-center">
      <h1 className="text-2xl font-bold text-gray-800 mb-3">No player on this account</h1>
      <p className="text-gray-600 mb-2">
        You're signed in as {user?.email}, but this account has no player in the game, and a new one couldn't be made.
      </p>
      <p className="text-red-600 mb-6" role="alert">{error}</p>
      <button onClick={signOut} className="px-4 py-2 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 transition">
        Sign out
      </button>
    </main>
  )
}
