import { useState } from 'react'
import AdminForm from './AdminForm'
import { DURATION_FIELDS, describeDuration, describeEffects, effectsFields, withEffects } from './effects'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Card, Opens, Panel, Waiting } from './ui'

/** Market events are called price overrides in the backend. */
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
    await Promise.all([overrides.reload(), prices.reload()]) // events move the targets
  }

  return (
    <>
      <Panel title="Market events" help="An event you make for one city. It changes supply and demand there for as long as it lasts, and prices follow over a few days.">
        {overrides.data.length === 0 && <p className="text-sm text-gray-500">There are no market events.</p>}
        {overrides.data.map((o) => (
          <Card
            key={o.id}
            title={`${o.city_tags.name} in ${o.cities?.name}`}
            actions={(
              <>
                <ActionButton onAction={() => send('DELETE', `/price-overrides/${o.id}?mode=expire`)}>End after the next day</ActionButton>
                <ActionButton variant="danger" confirm={{ title: 'Remove this event?', message: 'Prices start moving back on the next day.' }} onAction={() => send('DELETE', `/price-overrides/${o.id}?mode=immediate`)}>Remove now</ActionButton>
              </>
            )}
          >
            <p>{o.city_tags.description}</p>
            <p>{describeEffects(o.city_tags.effects)} ({describeDuration(o)})</p>
          </Card>
        ))}
        <Opens label="Add a market event">
          {(close) => (
            <AdminForm
              submitLabel="Add event" onCancel={close} initial={{ city_id: cityId }}
              fields={[
                { name: 'city_id', label: 'City', type: 'select', options: cities.data.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })) },
                { name: 'name', label: 'Name', maxLength: 100 },
                { name: 'description', label: 'Description', type: 'textarea', maxLength: 500 },
                ...effectsFields(items.data),
                ...DURATION_FIELDS,
              ]}
              onSubmit={async (values) => { await send('POST', '/price-overrides', withEffects(values)); close() }}
            />
          )}
        </Opens>
      </Panel>

      <Panel title="Prices" help="Prices follow stock: less than normal makes an item expensive, more makes it cheap. Setting a price changes the stock to match, and both move back toward normal from the next day. For a lasting change, add a market event above.">
        <select aria-label="City" value={cityId} onChange={(e) => setCityId(e.target.value)} className="rounded-md border border-gray-300 px-3 py-2 text-sm">
          <option value="">Choose a city...</option>
          {cities.data.map((c) => <option key={c.id} value={c.id}>{c.name}{!c.active && ' (retired)'}</option>)}
        </select>
        {cityId && <Waiting on={[prices]} />}
        {prices.data && (
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50">
              <tr>{['Item', 'Base price', 'Stock', 'Price now', 'Target', 'Set price'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {prices.data.map((p) => (
                <tr key={p.item_id}>
                  <td className="px-3 py-2 font-medium text-gray-800">{p.name}{!p.active && ' (retired)'}</td>
                  <td className="px-3 py-2">{p.base_price}</td>
                  <td className="px-3 py-2">{p.stock} of {p.normal_stock}</td>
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
    </>
  )
}
