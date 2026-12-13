import { useState } from 'react'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Panel, Waiting } from './ui'

const ACTION_STYLE = {
  CREATE: 'bg-green-100 text-green-800',
  UPDATE: 'bg-blue-100 text-blue-800',
  DELETE: 'bg-red-100 text-red-800',
}

/** What admins did, newest first. Older entries load a page at a time. */
export default function AuditLog() {
  const api = useAdminApi()
  const latest = useAdminData('/audit-log')
  const [older, setOlder] = useState(null) // { entries, more }, once older pages are loaded
  if (!latest.data) return <Waiting on={[latest]} />

  const entries = [...latest.data.entries, ...(older?.entries ?? [])]
  const more = older ? older.more : latest.data.more

  async function loadOlder() {
    const page = await api(`/audit-log?before=${encodeURIComponent(entries.at(-1).timestamp)}`)
    setOlder({ entries: [...(older?.entries ?? []), ...page.entries], more: page.more })
  }

  async function refresh() {
    setOlder(null)
    await latest.reload()
  }

  return (
    <Panel title="Audit log" help="Every change made in this panel, newest first. It is kept when an admin is removed.">
      <div>
        <ActionButton onAction={refresh}>Refresh</ActionButton>
      </div>
      {entries.length === 0 && <p className="text-sm italic text-gray-500">Nothing has been changed yet.</p>}
      {entries.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-gray-500">
              <tr>
                <th className="py-2 pr-4 font-medium">When</th>
                <th className="py-2 pr-4 font-medium">Admin</th>
                <th className="py-2 pr-4 font-medium">Action</th>
                <th className="py-2 pr-4 font-medium">What</th>
                <th className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => <Entry key={e.id} entry={e} />)}
            </tbody>
          </table>
        </div>
      )}
      {more && <ActionButton onAction={loadOlder}>Load older</ActionButton>}
    </Panel>
  )
}

function Entry({ entry }) {
  return (
    <tr className="border-b align-top last:border-0">
      <td className="whitespace-nowrap py-2 pr-4 text-gray-600">{new Date(entry.timestamp).toLocaleString()}</td>
      <td className="py-2 pr-4 text-gray-800">{entry.admin_email ?? <span className="italic text-gray-400">Removed ({entry.admin_id.slice(0, 8)})</span>}</td>
      <td className="py-2 pr-4">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_STYLE[entry.action] ?? 'bg-gray-100 text-gray-800'}`}>{entry.action}</span>
      </td>
      <td className="py-2 pr-4 text-gray-800">
        {entry.entity_type.replaceAll('_', ' ')}
        {entry.entity_id && <span className="block font-mono text-xs text-gray-400">{entry.entity_id}</span>}
      </td>
      <td className="py-2">
        {entry.details && (
          <details>
            <summary className="cursor-pointer text-gray-500">Show</summary>
            <pre className="mt-1 max-w-md overflow-x-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs text-gray-700">{JSON.stringify(entry.details, null, 2)}</pre>
          </details>
        )}
      </td>
    </tr>
  )
}
