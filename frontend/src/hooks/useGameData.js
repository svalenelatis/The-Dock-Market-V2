import { useCallback, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { apiCall } from '../lib/api'
import supabase from '../lib/supabase'
import { secondsUntilNextDay } from '../lib/gameClock'

/**
 * Everything the player pages read. Each hook returns a TanStack Query result:
 * `data` is undefined until it has loaded, and is kept while it is refreshed.
 * Show pages with components/Loaded.jsx, which handles loading and errors.
 *
 * Query keys start with 'player' for what belongs to the player. Call the function
 * from useRefreshPlayer() after the player does something.
 */

async function read(query) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

// ------------------------------------------------------------
// The world. Anyone can read it.
// ------------------------------------------------------------

/** Cities that are open for trade. Players can't read every column, so `select('*')` fails here. */
export function useCities() {
  return useQuery({
    queryKey: ['cities'],
    queryFn: () => read(supabase.from('cities').select('id, name, location').eq('active', true).order('name')),
  })
}

/**
 * `active` is whether players can buy the item in that city. They can sell it in any city.
 * @returns {{ data?: Record<string, Array<{ itemName: string, price: number, active: boolean }>> }} By city ID, sorted by name
 */
export function usePrices() {
  return useQuery({
    queryKey: ['prices'],
    queryFn: async () => {
      const rows = await read(supabase.from('price_sheets').select('city_id, price, items!inner(name, active, only_sold_in)'))
      const byCity = {}
      for (const { city_id, price, items } of rows) {
        const active = items.active && (!items.only_sold_in || items.only_sold_in === city_id)
        byCity[city_id] ||= []
        byCity[city_id].push({ itemName: items.name, price: Number(price), active })
      }
      for (const prices of Object.values(byCity)) prices.sort((a, b) => a.itemName.localeCompare(b.itemName))
      return byCity
    },
  })
}

export function useMapBounds() {
  return useQuery({
    queryKey: ['map'],
    queryFn: async () => {
      const [row] = await read(supabase.from('map_config').select('*').limit(1))
      return row ? { xMin: row.x_min, xMax: row.x_max, yMin: row.y_min, yMax: row.y_max } : { xMin: -5, xMax: 5, yMin: -5, yMax: 5 }
    },
  })
}

/** A game setting. `data` is null if it isn't saved, and the backend then uses its default. */
export function useSetting(key) {
  return useQuery({
    queryKey: ['setting', key],
    queryFn: async () => (await read(supabase.from('configurations').select('value').eq('key', key).maybeSingle()))?.value ?? null,
  })
}

// ------------------------------------------------------------
// The clock
// ------------------------------------------------------------

/** How long to wait before looking at the clock again: just after the next day, or a minute. */
function clockDelay(clock) {
  if (!clock?.next_day_at) return 60_000
  return Math.min(Math.max((secondsUntilNextDay(clock) + 2) * 1000, 5_000), 60_000)
}

/** The current day and when the next one starts. See lib/gameClock.js for turning it into times. */
export function useGameClock() {
  return useQuery({
    queryKey: ['clock'],
    queryFn: () => read(supabase.from('game_clock').select('*').single()),
    staleTime: 0,
    refetchInterval: (query) => clockDelay(query.state.data),
  })
}

// The day number changes first, and the market, trades and factories run after it.
// The browser can't see when they finish, so look a few times.
const NEW_DAY_REFRESHES_MS = [0, 5_000, 15_000, 45_000, 90_000]

/** Refresh everything when the day changes. Used once, in Layout. */
export function useRefreshOnNewDay() {
  const queryClient = useQueryClient()
  const day = useGameClock().data?.current_day
  const seen = useRef(day)

  useEffect(() => {
    if (day === undefined || day === seen.current) return
    const first = seen.current === undefined
    seen.current = day
    if (first) return
    const refresh = () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'clock' })
    NEW_DAY_REFRESHES_MS.forEach((ms) => setTimeout(refresh, ms))
  }, [day, queryClient])
}

// ------------------------------------------------------------
// The signed-in player
// ------------------------------------------------------------

/**
 * Keyed by user ID, never by the user object: Supabase sends a new one each time
 * the browser tab is shown. Refreshed whenever a page opens.
 */
function usePlayerQuery(name, load) {
  const userId = useAuth().user?.id
  return useQuery({ queryKey: ['player', userId, name], queryFn: () => load(userId), enabled: Boolean(userId), staleTime: 0 })
}

/** The player with `home_port: { name }`. `data` is null if this login has no player. */
export function usePlayer() {
  return usePlayerQuery('profile', (userId) =>
    read(supabase.from('players').select('*, home_port:cities!fk_players_home_port(name)').eq('id', userId).maybeSingle()))
}

/** @returns {{ data?: Record<string, number> }} Item name -> quantity */
export function useInventory() {
  return usePlayerQuery('inventory', async (userId) => {
    const rows = await read(supabase.from('player_inventories').select('item_name, quantity').eq('player_id', userId))
    return Object.fromEntries(rows.map((row) => [row.item_name, row.quantity]))
  })
}

export function useShips() {
  return usePlayerQuery('ships', (userId) =>
    read(supabase.from('ships').select('*').eq('player_id', userId).order('created_at', { ascending: false })))
}

/** @returns {{ data?: Record<string, Record<string, number>> }} Ship ID -> item name -> quantity. Empty ships are left out. */
export function useCargo() {
  return usePlayerQuery('cargo', async (userId) => {
    const rows = await read(supabase.from('ship_inventories').select('ship_id, item_name, quantity, ships!inner(player_id)').eq('ships.player_id', userId))
    const byShip = {}
    for (const { ship_id, item_name, quantity } of rows) (byShip[ship_id] ||= {})[item_name] = quantity
    return byShip
  })
}

export function useFactories() {
  return usePlayerQuery('factories', (userId) =>
    read(supabase.from('factories').select('*').eq('player_id', userId).order('created_at', { ascending: false })))
}

/** The player's Exchange: what is on offer in this stock, in slot order. Sold offers stay, with sold_on_day. */
export function useExchangeOffers() {
  return usePlayerQuery('exchange', (userId) =>
    read(supabase.from('exchange_offers').select('*').eq('player_id', userId).order('slot')))
}

export const TRADES_SHOWN = 50

/** The latest trades and trips home, newest first, with the names of the ship and city. */
export function useTrades() {
  return usePlayerQuery('trades', (userId) =>
    read(supabase
      .from('transactions')
      .select('*, ships(name), cities!transactions_target_city_id_fkey(name)')
      .eq('player_id', userId)
      .order('created_at', { ascending: false })
      .limit(TRADES_SHOWN)))
}

/** How long a trip would take: { days, arrivesOnDay }. Loads once there is a ship and a city. */
export function useTravelTime(shipId, cityId) {
  const { user, session } = useAuth()
  const day = useGameClock().data?.current_day
  return useQuery({
    queryKey: ['player', user?.id, 'travel', shipId, cityId, day],
    queryFn: () => apiCall(`/api/transactions/travel-time?shipId=${shipId}&targetCityId=${cityId}`, { token: session?.access_token }),
    enabled: Boolean(user && shipId && cityId),
  })
}

/** @returns {() => Promise<void>} Reloads what belongs to the player */
export function useRefreshPlayer() {
  const queryClient = useQueryClient()
  return useCallback(() => queryClient.invalidateQueries({ queryKey: ['player'] }), [queryClient])
}
