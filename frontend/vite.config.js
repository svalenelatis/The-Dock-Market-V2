import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // Validate required environment variables for production builds.
  // loadEnv reads .env files as well as the host's environment (Vercel).
  if (mode === 'production') {
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_URL']
    const missing = required.filter((key) => !env[key])
    if (missing.length > 0) {
      throw new Error(
        `Missing required environment variables for production build: ${missing.join(', ')}`
      )
    }
  }

  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          // Libraries change less often than the game, so browsers keep them cached across deploys
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            supabase: ['@supabase/supabase-js'],
            query: ['@tanstack/react-query'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
    },
  }
})
