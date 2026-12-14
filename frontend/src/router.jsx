import { lazy, Suspense } from 'react'
import { createBrowserRouter } from 'react-router-dom'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import AdminRoute from './components/AdminRoute'
import { Spinner } from './components/Loaded'
import ErrorPage from './pages/ErrorPage'
import Landing from './pages/Landing'
import Auth from './pages/Auth'
import VerifyEmail from './pages/VerifyEmail'
import Onboarding from './pages/Onboarding'
import Dashboard from './pages/Dashboard'
import Market from './pages/Market'
import Inventories from './pages/Inventories'
import Transactions from './pages/Transactions'
import Factories from './pages/Factories'
import Exchange from './pages/Exchange'

// Players never load the admin panel, so it is a separate download
const Admin = lazy(() => import('./pages/Admin'))

/** React Router 7's behaviour, switched on now. Pass to every router, and v7_startTransition to RouterProvider. */
export const future = {
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_relativeSplatPath: true,
  v7_skipActionErrorRevalidation: true,
}
export const providerFuture = { v7_startTransition: true }

const forPlayers = (page) => <ProtectedRoute>{page}</ProtectedRoute>

/** See docs/architecture.md (Frontend pages) before adding a page. */
export const routes = [
  {
    errorElement: <ErrorPage />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/auth', element: <Auth /> },
      { path: '/verify-email', element: <VerifyEmail /> },
      { path: '/onboarding', element: <ProtectedRoute onboarding><Onboarding /></ProtectedRoute> },
      {
        // Pages with the nav bar
        element: <Layout />,
        children: [
          { path: '/market', element: <Market /> },
          { path: '/dashboard', element: forPlayers(<Dashboard />) },
          { path: '/inventories', element: forPlayers(<Inventories />) },
          { path: '/transactions', element: forPlayers(<Transactions />) },
          { path: '/factories', element: forPlayers(<Factories />) },
          { path: '/exchange', element: forPlayers(<Exchange />) },
          { path: '/admin', element: <AdminRoute><Suspense fallback={<Spinner />}><Admin /></Suspense></AdminRoute> },
        ],
      },
    ],
  },
]

export default createBrowserRouter(routes, { future })
