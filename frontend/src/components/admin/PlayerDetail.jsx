import AdminForm from './AdminForm'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Card, DangerAction, DangerZone, Opens, Panel, Waiting } from './ui'

// Taking more than they have leaves zero
const AMOUNT = { name: 'amount', label: 'Amount to add, or negative to take', type: 'number' }
const asOptions = (names) => names.map((name) => ({ value: name, label: name }))
const listItems = (rows, empty) => rows.map((r) => `${r.item_name ?? r.item} × ${r.quantity}`).join(', ') || empty

/** One player: everything they own, and everything an admin can do about it. */
export default function PlayerDetail({ id, onChanged, onDeleted }) {
  const api = useAdminApi()
  const player = useAdminData(`/players/${id}`)
  const items = useAdminData('/items')
  const cities = useAdminData('/cities')
  if (!player.data || !items.data || !cities.data) return <Waiting on={[player, items, cities]} />

  const p = player.data
  const itemNames = items.data.map((i) => i.name)

  /** Send a change, then load the player again. */
  async function send(method, path, body) {
    await api(path, { method, body })
    await Promise.all([player.reload(), onChanged()])
  }

  return (
    <div className="border-t border-gray-200 pt-6">
      <h3 className="text-xl font-semibold text-gray-800">{p.email}</h3>
      <p className="mb-6 text-sm text-gray-500">
        {p.username}
        {p.archived && '. Archived: they can\'t act, and their factories are paused.'}
        {!p.onboarding_complete && '. They haven\'t finished onboarding.'}
      </p>
      <Waiting on={[player]} />

      <Panel title={`Gold: ${Number(p.gold).toLocaleString()}`}>
        <AdminForm
          inline clears submitLabel="Change gold"
          fields={[AMOUNT]}
          onSubmit={(body) => send('POST', `/players/${id}/gold`, body)}
        />
      </Panel>

      <Panel title="Inventory">
        <p className="text-sm text-gray-600">{listItems(p.inventory, 'Empty')}</p>
        <ChangeItems label="Change inventory" names={itemNames} held={p.inventory} onSubmit={(body) => send('POST', `/players/${id}/items`, body)} />
      </Panel>

      <Panel title="Home port" help="Ships already on their way home still arrive as planned. Other trips end at the new home port.">
        <AdminForm
          key={p.home_port_id}
          inline submitLabel="Save home port" initial={{ city_id: p.home_port_id }}
          fields={[{ name: 'city_id', label: 'City', type: 'select', options: cities.data.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })) }]}
          onSubmit={(body) => send('PUT', `/players/${id}/home-port`, body)}
        />
      </Panel>

      <Panel title={`Ships (${p.ships.length})`}>
        {p.ships.map((ship) => <Ship key={ship.id} ship={ship} names={itemNames} send={send} />)}
        <Opens label="Give a ship">
          {(close) => (
            <AdminForm
              fields={SHIP_FIELDS} initial={{ speed: 1, cargo_capacity: 15 }} submitLabel="Give ship" onCancel={close}
              onSubmit={async (body) => { await send('POST', '/ships', { ...body, player_id: id }); close() }}
            />
          )}
        </Opens>
      </Panel>

      <Panel title={`Factories (${p.factories.length})`}>
        {p.factories.map((factory) => <Factory key={factory.id} factory={factory} names={itemNames} send={send} />)}
        <Opens label="Give a factory">
          {(close) => (
            <AdminForm
              fields={factoryFields(itemNames)} submitLabel="Give factory" onCancel={close}
              onSubmit={async (values) => { await send('POST', '/factories', { ...factoryBody(values), player_id: id }); close() }}
            />
          )}
        </Opens>
      </Panel>

      <DangerZone>
        {p.archived ? (
          <DangerAction title="Bring this player back" help="They can play again, and their factories start running.">
            <ActionButton onAction={() => send('POST', `/players/${id}/unarchive`)}>Bring back from archive</ActionButton>
          </DangerAction>
        ) : (
          <DangerAction title="Archive this player" help="They can't act and their factories pause. You can bring them back.">
            <ActionButton
              variant="danger"
              confirm={{ title: 'Archive this player?', message: 'They can\'t act and their factories pause. Ships at sea finish their trips. You can bring them back.' }}
              onAction={() => send('POST', `/players/${id}/archive`)}
            >Archive</ActionButton>
          </DangerAction>
        )}
        <DangerAction title="Delete this player" help="Permanently deletes the player and everything they own. This can't be undone.">
          <ActionButton
            variant="danger"
            confirm={{ title: `Delete ${p.email}?`, message: 'This permanently deletes the player and everything they own. If they sign in again, they start over as a new player. Archive them instead if you might change your mind.' }}
            onAction={async () => { await api(`/players/${id}`, { method: 'DELETE' }); onDeleted() }}
          >Delete player</ActionButton>
        </DangerAction>
      </DangerZone>
    </div>
  )
}

/** Items that are held come first in the list, including any that no longer exist. */
function ChangeItems({ label, names, held, onSubmit, onCancel }) {
  const options = [...new Set([...held.map((r) => r.item_name), ...names])]
  return (
    <AdminForm
      inline clears submitLabel={label} onCancel={onCancel}
      fields={[
        { name: 'item_name', label: 'Item', type: 'select', options: asOptions(options) },
        { ...AMOUNT, step: 1 },
      ]}
      onSubmit={onSubmit}
    />
  )
}

const SHIP_FIELDS = [
  { name: 'name', label: 'Name', maxLength: 50 },
  { name: 'speed', label: 'Speed', type: 'number', step: 1, min: 1, max: 100 },
  { name: 'cargo_capacity', label: 'Cargo space', type: 'number', step: 1, min: 1, max: 1000 },
]

function describeTrip({ status, trip }) {
  if (status === 'READY') return 'Docked'
  if (!trip) return 'At sea with no trade. It will be freed when the next day starts.'
  return status === 'RETURNING'
    ? `Returning to ${trip.city}, home on day ${trip.arrives_on_day}`
    : `Sailing to ${trip.city}, arrives on day ${trip.arrives_on_day}`
}

function Ship({ ship, names, send }) {
  const used = ship.cargo.reduce((sum, row) => sum + row.quantity, 0)
  const path = `/ships/${ship.id}`
  return (
    <Card
      title={ship.name}
      actions={(
        <>
          <Opens label="Edit ship">
            {(close) => (
              <AdminForm fields={SHIP_FIELDS} initial={ship} submitLabel="Save ship" onCancel={close} onSubmit={async (body) => { await send('PUT', path, body); close() }} />
            )}
          </Opens>
          <Opens label="Change cargo">
            {(close) => <ChangeItems label="Change cargo" onCancel={close} names={names} held={ship.cargo} onSubmit={(body) => send('POST', `${path}/cargo`, body)} />}
          </Opens>
          {ship.status !== 'READY' && (
            <ActionButton
              confirm={{ title: `Free ${ship.name}?`, message: 'Its current trip is cancelled without trading, and it is docked at home now with its cargo aboard.' }}
              onAction={() => send('POST', `${path}/free`)}
            >Free ship</ActionButton>
          )}
          <ActionButton
            variant="danger"
            confirm={{ title: `Delete ${ship.name}?`, message: 'Its cargo and trade history are deleted with it.' }}
            onAction={() => send('DELETE', path)}
          >Delete ship</ActionButton>
        </>
      )}
    >
      <p>{describeTrip(ship)}. Speed {ship.speed}.</p>
      <p>Cargo ({used} of {ship.cargo_capacity}): {listItems(ship.cargo, 'empty')}</p>
    </Card>
  )
}

const factoryFields = (names) => [
  { name: 'type', label: 'Name', maxLength: 100 },
  { name: 'output_item', label: 'Makes', type: 'select', options: asOptions([...names, 'Gold']) },
  { name: 'output_quantity', label: 'How many each day', type: 'number', step: 1, min: 1, max: 10000 },
  { name: 'input_requirements', label: 'Uses each day', type: 'recipe', items: [...names, 'Gold'], help: 'Leave empty for a factory that needs nothing.' },
]

const factoryBody = ({ type, output_item, output_quantity, input_requirements }) => ({
  type, input_requirements, output_production: { item: output_item, quantity: output_quantity },
})

function Factory({ factory, names, send }) {
  const { factory_type, input_requirements, output_production, active } = factory
  const path = `/factories/${factory.id}`
  const values = { type: factory_type, output_item: output_production.item, output_quantity: output_production.quantity, input_requirements }
  return (
    <Card
      title={factory_type}
      badges={[!active && 'Paused']}
      actions={(
        <>
          <Opens label="Edit factory">
            {(close) => (
              <AdminForm fields={factoryFields(names)} initial={values} submitLabel="Save factory" onCancel={close} onSubmit={async (v) => { await send('PUT', path, factoryBody(v)); close() }} />
            )}
          </Opens>
          <ActionButton onAction={() => send('PUT', path, { ...factoryBody(values), active: !active })}>{active ? 'Pause factory' : 'Start factory'}</ActionButton>
          <ActionButton variant="danger" confirm={{ title: `Delete ${factory_type}?`, message: 'This can\'t be undone.' }} onAction={() => send('DELETE', path)}>Delete factory</ActionButton>
        </>
      )}
    >
      <p>Makes {listItems([output_production])} each day, using {listItems(input_requirements, 'nothing')}.</p>
    </Card>
  )
}
