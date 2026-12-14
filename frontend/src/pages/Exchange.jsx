import { useId, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useExchangeOffers, useGameClock, usePlayer, useRefreshPlayer, useSetting } from '../hooks/useGameData'
import Loaded from '../components/Loaded'
import ConfirmDialog from '../components/ConfirmDialog'
import { apiCall } from '../lib/api'
import { formatGold } from '../lib/formatters'

/**
 * The Exchange: the player's own shop of ships and buildings, restocked for
 * everyone every few days. What it sells is the `exchange` setting.
 */
export default function Exchange() {
  const player = usePlayer()
  const offers = useExchangeOffers()
  const clock = useGameClock()
  const setting = useSetting('exchange')
  return (
    <Loaded queries={[player, offers, clock, setting]}>
      {() => <Shop gold={Number(player.data.gold)} offers={offers.data} day={clock.data.current_day} setting={setting.data} />}
    </Loaded>
  )
}

/** The day the next stock is put out. Every shop restocks on day 1 and every refresh_days after. */
function nextRestock(day, refreshDays) {
  return day - ((day - 1) % refreshDays) + refreshDays
}

/** 'ship', 'shop' (sells goods for gold) or 'building' */
function offerKind(offer) {
  if (offer.kind === 'ship') return 'ship'
  return offer.spec.output_production?.item === 'Gold' ? 'shop' : 'building'
}

function Shop({ gold, offers, day, setting }) {
  const { session } = useAuth()
  const refresh = useRefreshPlayer()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirming, setConfirming] = useState(null) // { title, message, label, run }

  async function send(path, body) {
    setConfirming(null)
    setBusy(true)
    setError(null)
    try {
      await apiCall(path, { method: 'POST', body, token: session?.access_token })
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const buy = (offer, shipName) => send(`/api/exchange/offers/${offer.id}/buy`, shipName ? { ship_name: shipName } : {})
  const unsold = offers.filter((o) => o.sold_on_day == null)
  const rerolled = offers.some((o) => o.rerolled)
  const cost = setting?.reroll_cost
  const restock = setting && nextRestock(day, setting.refresh_days)

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <h1 className="text-2xl font-bold text-gray-800">The Exchange</h1>
        <p className="text-lg font-semibold text-yellow-600">{formatGold(gold)} Gold</p>
      </div>
      <p className="text-gray-600 mb-6">
        Ships and buildings for sale, just for you. Buildings go up at your home port.
        {restock && ` New stock arrives on day ${restock}.`}
      </p>

      {error && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {offers.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center">
          <p className="text-gray-500">Nothing is on offer yet.{restock && ` Come back on day ${restock}.`}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {offers.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              affordable={gold >= Number(offer.price)}
              busy={busy}
              onBuy={(shipName) => (offer.kind === 'ship'
                ? buy(offer, shipName)
                : setConfirming({
                  title: `Buy the ${offer.name}?`,
                  message: `It costs ${formatGold(offer.price)} gold and goes up at your home port.`,
                  label: 'Buy',
                  run: () => buy(offer),
                }))}
            />
          ))}
        </div>
      )}

      {cost != null && offers.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || rerolled || unsold.length === 0 || gold < cost}
            onClick={() => setConfirming({
              title: 'Reroll the Exchange?',
              message: `Everything you haven't bought is replaced, for ${formatGold(cost)} gold. You can do this once per stock.`,
              label: 'Reroll',
              run: () => send('/api/exchange/reroll'),
            })}
            className="px-4 py-2 text-sm font-medium rounded-md bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50 transition"
          >
            Reroll for {formatGold(cost)} gold
          </button>
          <span className="text-sm text-gray-500">
            {rerolled ? 'You have rerolled this stock.' : unsold.length === 0 ? 'You have bought everything.' : 'Once per stock.'}
          </span>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirming)}
        title={confirming?.title}
        message={confirming?.message}
        confirmLabel={confirming?.label}
        variant="warning"
        onConfirm={() => confirming.run()}
        onCancel={() => setConfirming(null)}
      />
    </main>
  )
}

const KIND_LABELS = { ship: 'Ship', building: 'Building', shop: 'Shop' }

function OfferCard({ offer, affordable, busy, onBuy }) {
  const id = useId()
  const [shipName, setShipName] = useState('')
  const kind = offerKind(offer)
  const sold = offer.sold_on_day != null
  const label = `Buy for ${formatGold(offer.price)} gold`

  function submit(e) {
    e.preventDefault()
    onBuy(shipName.trim())
  }

  return (
    <section aria-label={offer.name} className="relative bg-white rounded-lg shadow overflow-hidden">
      <div className={sold ? 'blur-sm opacity-60 select-none pointer-events-none' : ''} aria-hidden={sold || undefined}>
        <div className="p-5 border-b border-gray-100 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-800">{offer.name}</h2>
          <span className="text-xs font-medium px-2 py-1 rounded bg-blue-100 text-blue-700">{KIND_LABELS[kind]}</span>
        </div>
        <div className="p-5 space-y-3">
          <Details offer={offer} kind={kind} />
          <p className="text-lg font-bold text-yellow-600">{formatGold(offer.price)} Gold</p>
          {!sold && (
            <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
              {kind === 'ship' && (
                <div className="flex-1 min-w-[10rem]">
                  <label htmlFor={id} className="block text-sm font-medium text-gray-600">Name your ship</label>
                  <input
                    id={id}
                    value={shipName}
                    onChange={(e) => setShipName(e.target.value)}
                    required
                    maxLength={50}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={busy || !affordable}
                className="px-4 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition"
              >
                {label}
              </button>
            </form>
          )}
          {!sold && !affordable && <p className="text-sm text-gray-500">You need more gold.</p>}
        </div>
      </div>
      {sold && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-xl font-bold text-gray-700 bg-white/80 px-4 py-1 rounded">Sold</span>
        </div>
      )}
    </section>
  )
}

function Details({ offer, kind }) {
  if (kind === 'ship') {
    return <p className="text-sm text-gray-700">Speed {offer.spec.speed} · Cargo space {offer.spec.cargo_capacity}</p>
  }
  const inputs = offer.spec.input_requirements ?? []
  const output = offer.spec.output_production
  const takes = inputs.map((i) => `${i.quantity} ${i.item}`).join(', ')
  return (
    <ul className="text-sm text-gray-700 space-y-1">
      <li>{inputs.length === 0 ? 'Needs nothing' : `Takes ${takes} a day`}</li>
      <li>{kind === 'shop' ? `Pays ${formatGold(output.quantity)} gold a day` : `Makes ${output.quantity} ${output.item} a day`}</li>
      {inputs.length > 0 && <li className="text-gray-500">Skips any day it's missing one.</li>}
    </ul>
  )
}
