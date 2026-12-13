import { useState } from 'react'
import { TRADES_SHOWN, useCargo, useCities, useGameClock, usePlayer, usePrices, useSetting, useShips, useTrades } from '../hooks/useGameData'
import Loaded from '../components/Loaded'
import TradeForm from '../components/trades/TradeForm'
import TradeTable from '../components/trades/TradeTable'
import { clearDraft, readDraft } from '../components/trades/draft'
import { isUnderway } from '../lib/tradeHistory'

/** Ships on their way, past trades, and the form for sending a ship. */
export default function Transactions() {
  const trades = useTrades()
  const clock = useGameClock()
  const player = usePlayer()
  const ships = useShips()
  const cargo = useCargo()
  const cities = useCities()
  const prices = usePrices()
  const maxActions = useSetting('max_trade_actions')
  const [open, setOpen] = useState(() => readDraft() !== null)

  function close() {
    clearDraft()
    setOpen(false)
  }

  return (
    <Loaded queries={[trades, clock, player, ships, cargo, cities, prices, maxActions]}>
      {() => {
        const underway = trades.data.filter(isUnderway)
        const past = trades.data.filter((trade) => !isUnderway(trade))
        return (
          <main className="max-w-6xl mx-auto px-4 py-8">
            <div className="flex items-center justify-between mb-6">
              <h1 className="text-2xl font-bold text-gray-800">Transactions</h1>
              <button
                onClick={() => setOpen(true)}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 transition"
              >
                + New Transaction
              </button>
            </div>

            <section className="bg-white rounded-lg shadow p-6 mb-6" aria-labelledby="underway">
              <h2 id="underway" className="text-lg font-semibold text-gray-700 mb-4">At sea ({underway.length})</h2>
              {underway.length === 0
                ? <p className="text-gray-400 italic text-sm">No ships at sea.</p>
                : <TradeTable trades={underway} clock={clock.data} />}
            </section>

            <section className="bg-white rounded-lg shadow p-6" aria-labelledby="history">
              <h2 id="history" className="text-lg font-semibold text-gray-700 mb-4">History</h2>
              {past.length === 0
                ? <p className="text-gray-400 italic text-sm">No finished trips yet.</p>
                : <TradeTable trades={past} clock={clock.data} />}
              {trades.data.length === TRADES_SHOWN && (
                <p className="mt-3 text-xs text-gray-500">Only your latest {TRADES_SHOWN} trips are shown. Each way counts as one.</p>
              )}
            </section>

            {open && (
              <TradeForm
                player={player.data}
                ships={ships.data}
                cargoByShip={cargo.data}
                cities={cities.data}
                pricesByCity={prices.data}
                maxActions={maxActions.data ?? 10}
                clock={clock.data}
                onClose={close}
              />
            )}
          </main>
        )
      }}
    </Loaded>
  )
}
