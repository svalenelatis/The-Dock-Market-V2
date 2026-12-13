import { useInventory, usePlayer, useShips } from '../hooks/useGameData'
import Loaded from '../components/Loaded'
import ShipStatus from '../components/ShipStatus'
import { listCargo } from '../lib/cargo'
import { formatGold } from '../lib/formatters'

/** The player's gold, ships and inventory. */
export default function Dashboard() {
  const player = usePlayer()
  const ships = useShips()
  const inventory = useInventory()

  return (
    <Loaded queries={[player, ships, inventory]}>
      {() => {
        const items = listCargo(inventory.data)
        return (
          <main className="max-w-6xl mx-auto px-4 py-8">
            <h1 className="text-2xl font-bold text-gray-800 mb-6">Dashboard</h1>
            <section className="bg-white rounded-lg shadow p-6 mb-6">
              <h2 className="text-lg font-semibold text-gray-700 mb-2">Treasury</h2>
              <p className="text-3xl font-bold text-yellow-600">{formatGold(player.data.gold)} Gold</p>
            </section>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <section className="bg-white rounded-lg shadow p-6">
                <h2 className="text-lg font-semibold text-gray-700 mb-4">Ships ({ships.data.length})</h2>
                {ships.data.length === 0 && <p className="text-gray-500 text-sm">No ships yet.</p>}
                <ul className="space-y-3">
                  {ships.data.map((ship) => (
                    <li key={ship.id} className="flex justify-between items-center gap-3 border-b pb-2">
                      <span className="font-medium text-gray-800">{ship.name}</span>
                      <span className="ml-auto text-sm text-gray-600">Cargo space: {ship.cargo_capacity}</span>
                      <ShipStatus status={ship.status} />
                    </li>
                  ))}
                </ul>
              </section>

              <section className="bg-white rounded-lg shadow p-6">
                <h2 className="text-lg font-semibold text-gray-700 mb-4">Inventory</h2>
                {items.length === 0 && <p className="text-gray-500 text-sm">No items in inventory.</p>}
                <ul className="space-y-2">
                  {items.map(([name, quantity]) => (
                    <li key={name} className="flex justify-between items-center border-b pb-2">
                      <span className="text-gray-800">{name}</span>
                      <span className="text-sm font-medium text-gray-600">x{quantity}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </main>
        )
      }}
    </Loaded>
  )
}
