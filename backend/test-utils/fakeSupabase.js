/**
 * Minimal in-memory stand-in for the Supabase client, for testing game code
 * without a database. Supports the query shapes used in backend/game:
 *
 *   from(t).select(...).eq/neq/lte/in/ilike(...)[.order()][.single()|.maybeSingle()]
 *   from(t).update(obj) / insert(rows) / upsert(rows, { onConflict }) / delete()
 *   rpc('adjust_player_gold' | 'adjust_player_item' | 'adjust_ship_item' | 'start_next_day' | 'stock_exchange', args)
 *
 * Column lists in select() are ignored (full rows are returned). Store any
 * embedded relations directly on the row (e.g. price_sheets rows carry
 * `items: { name }`).
 *
 * The larger database functions (transfer_item, dispatch_ship, free_ship,
 * complete_onboarding, reset_game, and the exchange functions) are tested against real Postgres in
 * test-utils/database.test.js. Here, stub their answers with onRpc().
 */
function createFakeSupabase(seed = {}) {
  const tables = JSON.parse(JSON.stringify(seed))
  const rpcCalls = []
  const failingRpcs = new Set()
  const failingTables = new Set()
  const rpcStubs = new Map()
  let idSeq = 0

  /** row['a'], or row.a.b for a filter on a joined row ('a.b'). */
  const value = (row, col) => col.split('.').reduce((v, key) => v?.[key], row)
  const copy = (row) => JSON.parse(JSON.stringify(row))

  function from(table) {
    if (!tables[table]) tables[table] = []
    const state = { op: 'select', filters: [], payload: null, returning: false, single: null, conflict: null, order: [], limit: null }

    const builder = {
      select() {
        if (state.op !== 'select') state.returning = true
        return builder
      },
      match(query) { for (const [col, val] of Object.entries(query)) builder.eq(col, val); return builder },
      eq(col, val) { state.filters.push((r) => value(r, col) === val); return builder },
      neq(col, val) { state.filters.push((r) => r[col] !== val); return builder },
      lt(col, val) { state.filters.push((r) => r[col] != null && r[col] < val); return builder },
      lte(col, val) { state.filters.push((r) => r[col] != null && r[col] <= val); return builder },
      in(col, vals) { state.filters.push((r) => vals.includes(r[col])); return builder },
      ilike(col, pattern) {
        const text = pattern.slice(1, -1).replace(/\\(.)/g, '$1').toLowerCase() // only '%text%'
        state.filters.push((r) => r[col].toLowerCase().includes(text))
        return builder
      },
      order(col, { ascending = true } = {}) { state.order.push({ col, ascending }); return builder },
      limit(n) { state.limit = n; return builder },
      single() { state.single = 'one'; return builder },
      maybeSingle() { state.single = 'maybe'; return builder },
      update(obj) { state.op = 'update'; state.payload = obj; return builder },
      insert(rows) { state.op = 'insert'; state.payload = Array.isArray(rows) ? rows : [rows]; return builder },
      upsert(rows, { onConflict } = {}) {
        state.op = 'upsert'
        state.payload = Array.isArray(rows) ? rows : [rows]
        state.conflict = (onConflict || 'id').split(',')
        return builder
      },
      delete() { state.op = 'delete'; return builder },
      then(resolve, reject) {
        return Promise.resolve().then(execute).then(finish).then(resolve, reject)
      },
    }

    function insertRow(r) {
      idSeq++
      const row = { id: `gen-${idSeq}`, created_at: new Date(Date.UTC(2030, 0, 1) + idSeq).toISOString(), ...r }
      tables[table].push(row)
      return row
    }

    function finish(result) {
      if (!state.single || result.error) return result
      const rows = result.data || []
      if (rows.length === 1) return { data: rows[0], error: null }
      if (rows.length === 0 && state.single === 'maybe') return { data: null, error: null }
      return { data: null, error: { code: 'PGRST116', message: 'Expected one row' } }
    }

    function execute() {
      if (failingTables.has(`${state.op}:${table}`)) {
        return { data: null, error: { code: 'XX000', message: `${state.op} on ${table} exploded` } }
      }
      const rows = tables[table]
      const hit = rows.filter((r) => state.filters.every((f) => f(r)))

      switch (state.op) {
        case 'select': {
          const sorted = [...hit].sort((a, b) => {
            for (const { col, ascending } of state.order) {
              const [x, y] = [value(a, col), value(b, col)]
              if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1)
            }
            return 0
          })
          const data = (state.limit == null ? sorted : sorted.slice(0, state.limit)).map(copy)
          return { data, count: hit.length, error: null }
        }
        case 'update':
          for (const r of hit) Object.assign(r, copy(state.payload))
          return { data: state.returning ? hit.map(copy) : null, error: null }
        case 'insert': {
          const inserted = state.payload.map(insertRow)
          return { data: state.returning ? inserted.map(copy) : null, error: null }
        }
        case 'upsert': {
          const saved = state.payload.map((r) => {
            const existing = rows.find((row) => state.conflict.every((c) => row[c] === r[c]))
            return existing ? Object.assign(existing, copy(r)) : insertRow(r)
          })
          return { data: state.returning ? saved.map(copy) : null, error: null }
        }
        case 'delete':
          tables[table] = rows.filter((r) => !hit.includes(r))
          return { data: state.returning ? hit.map(copy) : null, error: null }
        default:
          throw new Error(`Unsupported op ${state.op}`)
      }
    }

    return builder
  }

  function adjustItem(table, ownerCol, ownerId, itemName, delta) {
    const rows = tables[table] || (tables[table] = [])
    let row = rows.find((r) => r[ownerCol] === ownerId && r.item_name === itemName)
    if (!row) {
      row = { id: `gen-${++idSeq}`, [ownerCol]: ownerId, item_name: itemName, quantity: 0 }
      rows.push(row)
    }
    row.quantity = Math.max(row.quantity + delta, 0)
    const qty = row.quantity
    if (qty === 0) tables[table] = rows.filter((r) => r !== row)
    return qty
  }

  /** The answer to rpc(): a promise that also accepts .single(). */
  function rpc(fn, args) {
    const answer = callRpc(fn, args)
    answer.single = () => answer
    return answer
  }

  async function callRpc(fn, args) {
    rpcCalls.push({ fn, args })
    if (failingRpcs.has(fn)) return { data: null, error: { message: `${fn} exploded` } }
    if (rpcStubs.has(fn)) return rpcStubs.get(fn)(args)

    switch (fn) {
      case 'adjust_player_gold': {
        const p = tables.players.find((r) => r.id === args.p_player_id)
        if (!p) return { data: null, error: { code: 'GM404', message: 'Player not found' } }
        p.gold = Math.max(Math.round((Number(p.gold) + args.p_delta) * 100) / 100, 0)
        return { data: p.gold, error: null }
      }
      case 'adjust_player_item':
        return { data: adjustItem('player_inventories', 'player_id', args.p_player_id, args.p_item_name, args.p_delta), error: null }
      case 'adjust_ship_item':
        return { data: adjustItem('ship_inventories', 'ship_id', args.p_ship_id, args.p_item_name, args.p_delta), error: null }
      case 'start_next_day': { // same rules as migration 020, for a running clock
        const clock = tables.game_clock[0]
        const due = clock.next_day_at && new Date(clock.next_day_at) <= new Date()
        if (args.p_from_day === null ? !due : clock.current_day !== args.p_from_day) {
          return args.p_from_day === null ? { data: null, error: null } : { data: null, error: { code: 'GM400', message: 'Day is already over' } }
        }
        clock.current_day++
        if (clock.next_day_at) clock.next_day_at = new Date(Date.now() + clock.day_length_minutes * 60000).toISOString()
        tables.game_day_steps ||= []
        for (const step of ['market', 'trades', 'factories', 'exchange']) tables.game_day_steps.push({ day: clock.current_day, step, status: 'waiting' })
        return { data: clock.current_day, error: null }
      }
      case 'stock_exchange': { // same rules as migration 028
        const offers = tables.exchange_offers || (tables.exchange_offers = [])
        const mine = (o) => o.player_id === args.p_player_id
        if (offers.some((o) => mine(o) && o.stocked_day === args.p_stocked_day)) return { data: false, error: null }
        tables.exchange_offers = offers.filter((o) => !mine(o))
        for (const o of args.p_offers) {
          tables.exchange_offers.push({ id: `gen-${++idSeq}`, player_id: args.p_player_id, stocked_day: args.p_stocked_day, rerolled: false, sold_on_day: null, ...copy(o) })
        }
        return { data: true, error: null }
      }
      default:
        return { data: null, error: { message: `Unknown rpc ${fn}` } }
    }
  }

  return {
    client: { from, rpc },
    tables: () => tables,
    rpcCalls,
    failRpc: (fn) => failingRpcs.add(fn),
    failTable: (op, table) => failingTables.add(`${op}:${table}`),
    onRpc: (fn, handler) => rpcStubs.set(fn, handler),
  }
}

module.exports = { createFakeSupabase }
