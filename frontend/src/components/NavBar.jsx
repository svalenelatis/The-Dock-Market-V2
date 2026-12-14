import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useAdminRole } from '../hooks/useAdminRole'
import GameClock from './GameClock'

/**
 * Shared navigation bar displayed on all pages (except auth/landing).
 *
 * Layout:
 *   LEFT  — Public links (always visible): Market, and the game clock
 *   RIGHT — Authenticated links (only when signed in): Dashboard, Inventories, Transactions, Factories, Exchange, Sign Out
 *           Admin link visible only to users with admin/super_admin role
 *
 * See docs/architecture.md (Frontend pages) before adding a page or link.
 */
export default function NavBar() {
  const { session, signOut } = useAuth()
  const location = useLocation()
  const isAdmin = Boolean(useAdminRole().role)

  function isActive(path) {
    return location.pathname === path
  }

  const linkBase = 'text-sm font-medium transition'
  const activeClass = 'text-blue-700 underline underline-offset-4'
  const inactiveClass = 'text-blue-600 hover:underline'

  return (
    <header className="bg-white shadow">
      <div className="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {/* Left side — Public navigation */}
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link to="/" className="text-lg font-bold text-gray-800 mr-4">
            Dock Market
          </Link>
          <Link
            to="/market"
            className={`${linkBase} ${isActive('/market') ? activeClass : inactiveClass}`}
          >
            Market
          </Link>
          <GameClock />
        </nav>

        {/* Right side — Authenticated navigation */}
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {session ? (
            <>
              <Link
                to="/dashboard"
                className={`${linkBase} ${isActive('/dashboard') ? activeClass : inactiveClass}`}
              >
                Dashboard
              </Link>
              <Link
                to="/inventories"
                className={`${linkBase} ${isActive('/inventories') ? activeClass : inactiveClass}`}
              >
                Inventories
              </Link>
              <Link
                to="/transactions"
                className={`${linkBase} ${isActive('/transactions') ? activeClass : inactiveClass}`}
              >
                Transactions
              </Link>
              <Link
                to="/factories"
                className={`${linkBase} ${isActive('/factories') ? activeClass : inactiveClass}`}
              >
                Factories
              </Link>
              <Link
                to="/exchange"
                className={`${linkBase} ${isActive('/exchange') ? activeClass : inactiveClass}`}
              >
                Exchange
              </Link>
              {isAdmin && (
                <Link
                  to="/admin"
                  className={`${linkBase} ${isActive('/admin') ? activeClass : inactiveClass}`}
                >
                  Admin
                </Link>
              )}
              <button
                onClick={signOut}
                className="text-sm text-gray-500 hover:text-gray-700 ml-2"
              >
                Sign Out
              </button>
            </>
          ) : (
            <Link
              to="/auth"
              className={`${linkBase} ${isActive('/auth') ? activeClass : inactiveClass}`}
            >
              Sign In
            </Link>
          )}
        </nav>
      </div>
    </header>
  )
}
