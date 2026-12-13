import { useState } from 'react'
import { useCargo, useInventory, useShips } from '../hooks/useGameData'
import { useTransfer } from '../hooks/useTransfer'
import Loaded from '../components/Loaded'
import ShipStatus from '../components/ShipStatus'
import TransferDialog from '../components/inventory/TransferDialog'
import { PLAYER, listCargo, roomFor, total } from '../lib/cargo'

/**
 * The player's inventory and their ships' cargo. Dragging an item moves as much of
 * it as fits. Clicking or tapping it, or pressing Enter or Space, asks how many.
 */
export default function Inventories() {
  const inventory = useInventory()
  const ships = useShips()
  const cargo = useCargo()
  return (
    <Loaded queries={[inventory, ships, cargo]}>
      {() => <Holds inventory={inventory.data} ships={ships.data} cargoByShip={cargo.data} />}
    </Loaded>
  )
}

function Holds({ inventory, ships, cargoByShip }) {
  const transfer = useTransfer()
  const [dragged, setDragged] = useState(null) // { item, from }
  const [over, setOver] = useState(null) // the place it is held over
  const [chosen, setChosen] = useState(null) // { item, from }, in the transfer window

  const held = ({ item, from }) => (from === PLAYER ? inventory : cargoByShip[from])?.[item] ?? 0
  const room = (from, to) => roomFor(from, to, ships, cargoByShip)

  function move({ item, from }, quantity, to) {
    if (!transfer.isPending && quantity > 0) transfer.mutate({ item, quantity, from, to })
  }

  const place = (id) => ({
    cargo: id === PLAYER ? inventory : cargoByShip[id],
    busy: transfer.isPending,
    accepts: Boolean(dragged) && room(dragged.from, id) > 0,
    isOver: over === id,
    onOver: (isOver) => setOver((current) => (isOver ? id : current === id ? null : current)),
    onDrag: (item) => setDragged(item && { item, from: id }),
    onDrop: () => {
      if (dragged) move(dragged, Math.min(held(dragged), room(dragged.from, id)), id)
      setDragged(null)
      setOver(null)
    },
    onChoose: (item) => setChosen({ item, from: id }),
  })

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-800">Inventories</h1>
      <p className="text-sm text-gray-500 mt-1 mb-6">Tap or click an item to choose how many to move, or drag it to move as much as fits.</p>

      {transfer.isError && (
        <p className="fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg text-sm font-medium bg-red-600 text-white" role="alert">
          {transfer.error.message}
          <button onClick={() => transfer.reset()} aria-label="Dismiss" className="ml-3">✕</button>
        </p>
      )}

      {chosen && held(chosen) > 0 && (
        <TransferDialog
          item={chosen.item}
          from={chosen.from}
          available={held(chosen)}
          ships={ships}
          room={(to) => room(chosen.from, to)}
          busy={transfer.isPending}
          onMove={(quantity, to) => {
            move(chosen, quantity, to)
            setChosen(null)
          }}
          onClose={() => setChosen(null)}
        />
      )}

      <Place {...place(PLAYER)} name="Personal Inventory" docked />

      <h2 className="text-lg font-semibold text-gray-700 mb-4">Ship Cargo</h2>
      {ships.length === 0 && <p className="bg-white rounded-lg shadow p-6 text-gray-400 italic">No ships found.</p>}
      {ships.map((ship) => (
        <Place key={ship.id} {...place(ship.id)} name={ship.name} docked={ship.status === 'READY'} status={<ShipStatus status={ship.status} />}>
          <p className="text-sm text-gray-500 mb-4">
            Speed: <span className="font-medium text-gray-700 mr-4">{ship.speed}</span>
            Cargo: <span className="font-medium text-gray-700">{total(cargoByShip[ship.id])} / {ship.cargo_capacity}</span>
          </p>
        </Place>
      ))}
    </main>
  )
}

/** The player's inventory or one ship's hold. Items can be dragged out of it and dropped on it. */
function Place({ name, status, docked, cargo, busy, accepts, isOver, onOver, onDrag, onDrop, onChoose, children }) {
  const items = listCargo(cargo)
  const movable = docked && !busy
  return (
    <section
      aria-label={name}
      aria-busy={busy}
      className={`relative bg-white rounded-lg shadow p-6 mb-6 transition-all ${isOver && accepts ? 'ring-2 ring-blue-400' : ''}`}
      onDragOver={(e) => {
        if (!accepts) return // the browser then shows it can't be dropped here
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      }}
      onDragEnter={(e) => {
        if (accepts) e.preventDefault()
        onOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && onOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        onDrop()
      }}
    >
      {isOver && accepts && (
        <p className="absolute inset-0 z-10 flex items-center justify-center bg-blue-50/80 backdrop-blur-sm rounded-lg text-lg font-semibold text-blue-700">
          Move to {name}?
        </p>
      )}
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-lg font-semibold text-gray-700">{name}</h3>
        {status}
      </div>
      {children}
      {items.length === 0 && <p className="text-gray-400 italic">Empty</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {items.map(([item, quantity]) => (
          <div
            key={item}
            role="button"
            tabIndex={docked ? 0 : -1}
            aria-disabled={!movable}
            draggable={movable}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', item) // Required for Firefox
              onDrag(item)
            }}
            onDragEnd={() => onDrag(null)}
            onClick={() => movable && onChoose(item)}
            onKeyDown={(e) => {
              if ((e.key !== 'Enter' && e.key !== ' ') || !movable) return
              e.preventDefault()
              onChoose(item)
            }}
            className={`flex justify-between items-center bg-gray-50 rounded px-3 py-2 select-none text-sm ${
              movable ? 'cursor-grab active:cursor-grabbing hover:bg-gray-100 hover:shadow-sm transition' : 'opacity-60'
            }`}
          >
            <span className="text-gray-800">{item}</span>
            <span className="font-medium text-gray-600">x{quantity}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
