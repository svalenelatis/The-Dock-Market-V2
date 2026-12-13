import { isRouteErrorResponse, useRouteError } from 'react-router-dom'

/** Shown for addresses that don't exist, and when a page crashes. */
export default function ErrorPage() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  const button = 'px-4 py-2 font-medium rounded-md transition'

  return (
    <main className="min-h-screen bg-gray-100 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white rounded-lg shadow-md p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-800 mb-3">{notFound ? 'Page not found' : 'Something went wrong'}</h1>
        <p className="text-gray-600 mb-6">
          {notFound ? "There's nothing at this address." : 'This page stopped working. Your game is saved. Reloading usually fixes it.'}
        </p>
        <div className="flex justify-center gap-3">
          {!notFound && (
            <button onClick={() => window.location.reload()} className={`${button} bg-blue-600 text-white hover:bg-blue-700`}>Reload</button>
          )}
          {/* A full page load, so nothing is left over from the crash */}
          <a href="/" className={`${button} bg-gray-200 text-gray-800 hover:bg-gray-300`}>Home</a>
        </div>
      </div>
    </main>
  )
}
