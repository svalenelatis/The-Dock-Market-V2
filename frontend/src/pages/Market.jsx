import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useCities, useMapBounds, usePrices, useShips } from '../hooks/useGameData'
import Loaded from '../components/Loaded'
import MapContainer from '../components/market/MapContainer'
import PriceModal from '../components/market/PriceModal'
import { saveDraft } from '../components/trades/draft'

/**
 * The world map. Choosing a city shows its prices. Anyone can open it, and
 * signed-in players can start a trip to the city from there.
 */
export default function Market() {
  const bounds = useMapBounds()
  const cities = useCities()
  const prices = usePrices()
  const { user } = useAuth()
  const ships = useShips()
  const navigate = useNavigate()
  const [cityId, setCityId] = useState(null)
  const close = useCallback(() => setCityId(null), [])

  // Not waited for: the map shows without it, and signed-out visitors have no ships
  const docked = (ships.data ?? []).filter((s) => s.status === 'READY')

  /** Open the trade form for this city, with the ship chosen if only one is in port. */
  function sendShip(id) {
    saveDraft({ shipId: docked.length === 1 ? docked[0].id : '', cityId: id, actions: [] })
    navigate('/transactions')
  }

  return (
    <Loaded queries={[bounds, cities, prices]}>
      {() => {
        const city = cities.data.find((c) => c.id === cityId)
        return (
          <main className="max-w-6xl mx-auto px-4 py-6">
            <MapContainer cities={cities.data} mapConfig={bounds.data} onCityClick={setCityId} />
            {city && (
              <PriceModal
                cityName={city.name}
                prices={prices.data[city.id] ?? []}
                onClose={close}
                trade={user && ships.data && {
                  onSend: () => sendShip(city.id),
                  unavailable: docked.length === 0 && (ships.data.length === 0 ? "You don't have a ship" : 'All your ships are at sea'),
                }}
              />
            )}
          </main>
        )
      }}
    </Loaded>
  )
}
