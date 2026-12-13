import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { apiCall } from '../lib/api'
import { PLAYER, transferRequest, withItem } from '../lib/cargo'

/**
 * Moves cargo between the player's inventory and their docked ships. The page shows
 * the move immediately, and puts it back if it fails. Don't start another while
 * `isPending`: it stays true until the real amounts have loaded.
 *
 * mutate({ item, quantity, from, to }), where from and to are PLAYER or a ship ID
 */
export function useTransfer() {
  const { user, session } = useAuth()
  const queryClient = useQueryClient()
  const inventoryKey = ['player', user?.id, 'inventory']
  const cargoKey = ['player', user?.id, 'cargo']

  function add(place, item, amount) {
    if (place === PLAYER) queryClient.setQueryData(inventoryKey, (inventory) => withItem(inventory, item, amount))
    else queryClient.setQueryData(cargoKey, (cargo) => ({ ...cargo, [place]: withItem(cargo?.[place], item, amount) }))
  }

  return useMutation({
    mutationFn: (move) => apiCall('/api/inventory/transfer', { method: 'POST', body: transferRequest(move), token: session?.access_token }),
    onMutate: async ({ item, quantity, from, to }) => {
      await queryClient.cancelQueries({ queryKey: ['player'] }) // an older answer would undo the move on screen
      const before = { inventory: queryClient.getQueryData(inventoryKey), cargo: queryClient.getQueryData(cargoKey) }
      add(from, item, -quantity)
      add(to, item, quantity)
      return before
    },
    onError: (_err, _move, before) => {
      queryClient.setQueryData(inventoryKey, before?.inventory)
      queryClient.setQueryData(cargoKey, before?.cargo)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['player'] }),
  })
}
