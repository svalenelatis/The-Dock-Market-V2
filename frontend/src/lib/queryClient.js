import { QueryClient } from '@tanstack/react-query'

/**
 * The cache behind every hook in hooks/. Data is shared between pages. If it is older
 * than staleTime, it is refreshed in the background when a page opens or the browser
 * tab is shown again. What is already on screen stays there while that happens.
 */
export function createQueryClient(defaults = {}) {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, ...defaults } } })
}
