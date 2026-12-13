import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { usePlayer } from '../hooks/useGameData'
import Loaded, { Spinner } from './Loaded'

/**
 * Shows its children to signed-in players. Others go to /auth, and players who
 * haven't finished onboarding go to /onboarding.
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

function NoPlayer() {
  const { user, signOut } = useAuth()
  return (
    <main className="max-w-md mx-auto px-4 py-16 text-center">
      <h1 className="text-2xl font-bold text-gray-800 mb-3">No player on this account</h1>
      <p className="text-gray-600 mb-6">
        You're signed in as {user?.email}, but this account has no player in the game. An admin may have removed it.
        Ask whoever runs this game, or sign in with another account.
      </p>
      <button onClick={signOut} className="px-4 py-2 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 transition">
        Sign out
      </button>
    </main>
  )
}
