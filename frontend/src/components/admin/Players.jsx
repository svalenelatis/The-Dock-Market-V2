import { useEffect, useState } from 'react'
import PlayerDetail from './PlayerDetail'
import { useAdminData } from './useAdmin'
import { Panel, Waiting } from './ui'

const SEARCH_DELAY_MS = 300

export default function Players() {
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [archived, setArchived] = useState(false)
  const [selectedId, setSelectedId] = useState(null)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const players = useAdminData(`/players?${new URLSearchParams({ q: search, archived })}`)

  return (
    <>
      <Panel title="Players">
        <div className="flex flex-wrap items-center gap-4">
          <input
            type="search"
            aria-label="Search by email"
            placeholder="Search by email"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="w-72 rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Include archived
          </label>
        </div>
        <Waiting on={[players]} />
        {players.data?.length === 0 && <p className="text-sm text-gray-500">No players found.</p>}
        {players.data?.length > 0 && (
          <ul className="max-h-64 divide-y divide-gray-200 overflow-y-auto rounded-md border border-gray-200">
            {players.data.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={p.id === selectedId}
                  onClick={() => setSelectedId(p.id)}
                  className={`flex w-full justify-between px-4 py-2 text-left text-sm ${p.id === selectedId ? 'bg-blue-50' : 'hover:bg-gray-50'}`}
                >
                  <span>{p.email}{p.archived && ' (archived)'}</span>
                  <span className="text-gray-500">{Number(p.gold).toLocaleString()} gold</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {players.data?.length === 50 && <p className="text-sm text-gray-500">Showing the first 50. Search to find others.</p>}
      </Panel>

      {selectedId && (
        <PlayerDetail
          key={selectedId}
          id={selectedId}
          onChanged={players.reload}
          onDeleted={() => { setSelectedId(null); players.reload() }}
        />
      )}
    </>
  )
}
