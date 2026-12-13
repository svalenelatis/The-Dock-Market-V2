import { useState } from 'react'
import AdminForm from './AdminForm'
import { DURATION_FIELDS, describeDuration, describeEffects, effectsField } from './effects'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Card, Opens, Panel, Waiting } from './ui'

export default function Market() {
  const api = useAdminApi()
  const cities = useAdminData('/cities')
  const items = useAdminData('/items')
  const overrides = useAdminData('/price-overrides')
  const [cityId, setCityId] = useState('')
  const prices = useAdminData(cityId ? `/market/${cityId}` : null)
  if (!cities.data || !items.data || !overrides.data) return <Waiting on={[cities, items, overrides]} />

  async function send(method, path, body) {
    await api(path, { method, body })
    await Promise.all([overrides.reload(), prices.reload()]) // overrides move the targets
  }

  return (
    <>
      <Panel title="Prices" help="Setting a price is a one-time nudge: it drifts back to its target from the next day. For a lasting change, add a price override.">
        <select aria-label="City" value={cityId} onChange={(e) => setCityId(e.target.value)} className="rounded-md border border-gray-300 px-3 py-2 text-sm">
          <option value="">Choose a city...</option>
          {cities.data.map((c) => <option key={c.id} value={c.id}>{c.name}{!c.active && ' (retired)'}</option>)}
        </select>
        {cityId && <Waiting on={[prices]} />}
        {prices.data && (
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50">
              <tr>{['Item', 'Base price', 'Price now', 'Target', 'Set price'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {prices.data.map((p) => (
                <tr key={p.item_id}>
                  <td className="px-3 py-2 font-medium text-gray-800">{p.name}{!p.active && ' (retired)'}</td>
                  <td className="px-3 py-2">{p.base_price}</td>
                  <td className="px-3 py-2">{p.price}</td>
                  <td className="px-3 py-2">{p.active ? p.target : 'Not moving'}</td>
                  <td className="px-3 py-2">
                    <AdminForm
                      key={cityId} inline clears submitLabel="Set"
                      fields={[{ name: 'price', label: <span className="sr-only">New price of {p.name}</span>, type: 'number', min: 0.01, max: 1000000 }]}
                      onSubmit={(body) => send('PUT', `/market/${cityId}/${p.item_id}`, body)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel title="Price overrides" help="An override changes demand in one city for as long as it lasts, and prices there follow.">
        {overrides.data.length === 0 && <p className="text-sm text-gray-500">There are no price overrides.</p>}
        {overrides.data.map((o) => (
          <Card
            key={o.id}
            title={`${o.city_tags.name} in ${o.cities?.name}`}
            actions={(
              <>
                <ActionButton onAction={() => send('DELETE', `/price-overrides/${o.id}?mode=expire`)}>End after the next day</ActionButton>
                <ActionButton variant="danger" confirm={{ title: 'Remove this override?', message: 'Prices start moving back on the next day.' }} onAction={() => send('DELETE', `/price-overrides/${o.id}?mode=immediate`)}>Remove now</ActionButton>
              </>
            )}
          >
            <p>{o.city_tags.description}</p>
            <p>{describeEffects(o.city_tags.effects)} ({describeDuration(o)})</p>
          </Card>
        ))}
        <Opens label="Add a price override">
          {(close) => (
            <AdminForm
              submitLabel="Add override" onCancel={close} initial={{ city_id: cityId }}
              fields={[
                { name: 'city_id', label: 'City', type: 'select', options: cities.data.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })) },
                { name: 'name', label: 'Name', maxLength: 100 },
                { name: 'description', label: 'Description', type: 'textarea', maxLength: 500 },
                effectsField(items.data),
                ...DURATION_FIELDS,
              ]}
              onSubmit={async (body) => { await send('POST', '/price-overrides', body); close() }}
            />
          )}
        </Opens>
      </Panel>
    </>
  )
}
