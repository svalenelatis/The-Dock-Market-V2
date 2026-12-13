import { useState } from 'react'
import AdminForm from './AdminForm'
import ClockWidget from './ClockWidget'
import { useAdminApi, useAdminData } from './useAdmin'
import { DangerAction, DangerZone, Opens, Panel, Waiting } from './ui'

export default function Overview() {
  const api = useAdminApi()
  const counts = useAdminData('/game')
  const [resets, setResets] = useState(0)

  async function reset(values) {
    await api('/game/reset', { method: 'POST', body: values })
    setResets((n) => n + 1)
    await counts.reload()
  }

  return (
    <>
      <Panel title="Game clock">
        <ClockWidget key={resets} />
      </Panel>

      <Panel title="Right now">
        <Waiting on={[counts]} />
        {counts.data && (
          <ul className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-gray-600">
            <li><b className="text-lg text-gray-800">{counts.data.players}</b> players ({counts.data.archivedPlayers} archived)</li>
            <li><b className="text-lg text-gray-800">{counts.data.ships}</b> ships ({counts.data.shipsAtSea} at sea)</li>
            <li><b className="text-lg text-gray-800">{counts.data.factories}</b> factories</li>
            <li><b className="text-lg text-gray-800">{counts.data.trades}</b> trades so far</li>
          </ul>
        )}
      </Panel>

      <DangerZone>
        <DangerAction title="Start over" help="Deletes every player's progress and goes back to day 1. This can't be undone.">
          <Opens label="Reset the game" variant="danger">
            {(close) => (
              <>
                <div className="mb-3 space-y-2 text-sm text-gray-600">
                  <p><b>Deletes for every player:</b> gold, items, ships, cargo, factories and trades. Random events and temporary market events end.</p>
                  <p><b>Keeps:</b> accounts, admins, home ports, cities, items, permanent tags and market events, and settings.</p>
                  <p>Prices return to what is normal in each city, players go through onboarding again, and the clock waits on day 1 until you resume it. This can't be undone.</p>
                </div>
                <AdminForm
                  fields={[{ name: 'confirm', label: 'Type RESET to confirm', autoComplete: 'off' }]}
                  submitLabel="Delete and start over"
                  variant="danger"
                  onCancel={close}
                  onSubmit={async (values) => { await reset(values); close() }}
                />
              </>
            )}
          </Opens>
        </DangerAction>
      </DangerZone>
    </>
  )
}
