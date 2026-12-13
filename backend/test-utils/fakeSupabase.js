/**
 * Minimal in-memory stand-in for the Supabase client, for tests of the daily
 * game processing. Supports the query shapes used in routes/admin/daily-update.js:
 *
 *   from(t).select(...).eq/neq/lte/in(...)            -> { data, error }
 *   from(t).update(obj).<filters>[.select()]          -> { data, error }
 *   from(t).insert(rows) / from(t).delete().<filters> -> { data, error }
 *   rpc('adjust_player_gold' | 'adjust_player_item' | 'adjust_ship_item', args)
 *
 * Column lists in select() are ignored (full rows are returned). Store any
 * embedded relations directly on the row (e.g. price_sheets rows carry
 * `items: { name }`).
 */
function createFakeSupabase(seed = {}) {
  const tables = JSON.parse(JSON.stringify(seed))
  const rpcCalls = []
  const failingRpcs = new Set()
  let idSeq = 0

  const copy = (row) => JSON.parse(JSON.stringify(row))

  function from(table) {
    if (!tables[table]) tables[table] = []
    const state = { op: 'select', filters: [], payload: null, returning: false }

    const builder = {
      select() {
        if (state.op !== 'select') state.returning = true
        return builder
      },
      eq(col, val) { state.filters.push((r) => r[col] === val); return builder },
      neq(col, val) { state.filters.push((r) => r[col] !== val); return builder },
      lte(col, val) { state.filters.push((r) => r[col] <= val); return builder },
      in(col, vals) { state.filters.push((r) => vals.includes(r[col])); return builder },
      update(obj) { state.op = 'update'; state.payload = obj; return builder },
      insert(rows) { state.op = 'insert'; state.payload = Array.isArray(rows) ? rows : [rows]; return builder },
      delete() { state.op = 'delete'; return builder },
      then(resolve, reject) {
        return Promise.resolve().then(execute).then(resolve, reject)
      },
    }

    function execute() {
      const rows = tables[table]
      const hit = rows.filter((r) => state.filters.every((f) => f(r)))

      switch (state.op) {
        case 'select':
          return { data: hit.map(copy), error: null }
        case 'update':
          for (const r of hit) Object.assign(r, state.payload)
          return { data: state.returning ? hit.map(copy) : null, error: null }
        case 'insert': {
          const inserted = state.payload.map((r) => {
            idSeq++
            return {
              id: `gen-${idSeq}`,
              created_at: new Date(Date.UTC(2030, 0, 1) + idSeq).toISOString(),
              ...r,
            }
          })
          rows.push(...inserted)
          return { data: state.returning ? inserted.map(copy) : null, error: null }
        }
        case 'delete':
          tables[table] = rows.filter((r) => !hit.includes(r))
          return { data: null, error: null }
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

  async function rpc(fn, args) {
    rpcCalls.push({ fn, args })
    if (failingRpcs.has(fn)) return { data: null, error: { message: `${fn} exploded` } }

    switch (fn) {
      case 'adjust_player_gold': {
        const p = tables.players.find((r) => r.id === args.p_player_id)
        if (!p) return { data: null, error: { message: 'Player not found' } }
        p.gold = Math.round((Number(p.gold) + args.p_delta) * 100) / 100
        return { data: p.gold, error: null }
      }
      case 'adjust_player_item':
        return { data: adjustItem('player_inventories', 'player_id', args.p_player_id, args.p_item_name, args.p_delta), error: null }
      case 'adjust_ship_item':
        return { data: adjustItem('ship_inventories', 'ship_id', args.p_ship_id, args.p_item_name, args.p_delta), error: null }
      default:
        return { data: null, error: { message: `Unknown rpc ${fn}` } }
    }
  }

  return {
    client: { from, rpc },
    tables: () => tables,
    rpcCalls,
    failRpc: (fn) => failingRpcs.add(fn),
  }
}

module.exports = { createFakeSupabase }
