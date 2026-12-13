export function Spinner() {
  return (
    <div className="flex items-center justify-center min-h-[50vh]" role="status" aria-label="Loading">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
    </div>
  )
}

/**
 * Shows its children once every query has data. Until then it shows a spinner, or
 * an error with a button to try again. If a later refresh fails, the old data stays.
 * @param {{ queries: object[], children: () => import('react').ReactNode }} props
 */
export default function Loaded({ queries, children }) {
  const missing = queries.filter((q) => q.data === undefined)
  const failed = missing.filter((q) => q.isError)

  if (failed.length > 0) {
    return (
      <div className="flex items-center justify-center min-h-[50vh] px-4">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md w-full text-center" role="alert">
          <p className="text-red-700 mb-4">Could not load this page: {failed[0].error.message}</p>
          <button
            onClick={() => failed.forEach((q) => q.refetch())}
            disabled={failed.some((q) => q.isFetching)}
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 transition"
          >
            Try again
          </button>
        </div>
      </div>
    )
  }
  return missing.length > 0 ? <Spinner /> : children()
}
