import { useCallback, useState } from 'react'
import { useCities, useMapBounds, usePrices } from '../hooks/useGameData'
import Loaded from '../components/Loaded'
import MapContainer from '../components/market/MapContainer'
import PriceModal from '../components/market/PriceModal'

/** The world map. Choosing a city shows its prices. Anyone can open it. */
export default function Market() {
  const bounds = useMapBounds()
  const cities = useCities()
  const prices = usePrices()
  const [cityId, setCityId] = useState(null)
  const close = useCallback(() => setCityId(null), [])

  return (
    <Loaded queries={[bounds, cities, prices]}>
      {() => {
        const city = cities.data.find((c) => c.id === cityId)
        return (
          <main className="max-w-6xl mx-auto px-4 py-6">
            <MapContainer cities={cities.data} mapConfig={bounds.data} onCityClick={setCityId} />
            {city && <PriceModal cityName={city.name} prices={prices.data[city.id] ?? []} onClose={close} />}
          </main>
        )
      }}
    </Loaded>
  )
}
