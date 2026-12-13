import { describe, it, expect } from 'vitest'
import { PLAYER, listCargo, roomFor, total, transferRequest, withItem } from './cargo'

const ships = [
  { id: 'a', status: 'READY', cargo_capacity: 10 },
  { id: 'b', status: 'READY', cargo_capacity: 5 },
  { id: 'away', status: 'RETURNING', cargo_capacity: 50 },
]
const cargoByShip = { a: { Iron: 4 }, b: { Iron: 3, Grain: 9 } }

describe('cargo', () => {
  it('adds, takes and lists without changing what it is given', () => {
    const cargo = { Iron: 2 }
    expect(withItem(cargo, 'Grain', 3)).toEqual({ Iron: 2, Grain: 3 })
    expect(withItem(cargo, 'Iron', -2)).toEqual({})
    expect(withItem(undefined, 'Iron', 1)).toEqual({ Iron: 1 })
    expect(cargo).toEqual({ Iron: 2 })
    expect([total({ Iron: 2, Grain: 3 }), total()]).toEqual([5, 0])
    expect(listCargo({ Iron: 2, Grain: 3 })).toEqual([['Grain', 3], ['Iron', 2]])
  })

  it('knows where cargo can go', () => {
    const room = (from, to) => roomFor(from, to, ships, cargoByShip)
    expect(room(PLAYER, 'a')).toBe(6)
    expect(room('b', 'a')).toBe(6)
    expect(room('a', 'b')).toBe(0) // overfull
    expect(room('a', PLAYER)).toBe(Infinity)
    expect([room('a', 'a'), room(PLAYER, PLAYER), room(PLAYER, 'away'), room('away', PLAYER)]).toEqual([0, 0, 0, 0])
  })

  it('builds each kind of transfer', () => {
    const move = { item: 'Iron', quantity: 2 }
    expect(transferRequest({ ...move, from: PLAYER, to: 'a' })).toEqual({ item_name: 'Iron', quantity: 2, direction: 'to_ship', ship_id: 'a' })
    expect(transferRequest({ ...move, from: 'a', to: PLAYER })).toEqual({ item_name: 'Iron', quantity: 2, direction: 'to_player', ship_id: 'a' })
    expect(transferRequest({ ...move, from: 'a', to: 'b' })).toEqual({ item_name: 'Iron', quantity: 2, direction: 'ship_to_ship', ship_id: 'a', destination_ship_id: 'b' })
  })
})
