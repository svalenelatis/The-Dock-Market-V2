import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from './contexts/AuthContext'
import { createQueryClient } from './lib/queryClient'
import router, { providerFuture } from './router'

const queryClient = createQueryClient()

/** Sign-in state and game data are available to every page. */
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} future={providerFuture} />
      </AuthProvider>
    </QueryClientProvider>
  )
}
