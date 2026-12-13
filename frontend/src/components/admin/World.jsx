import { useState } from 'react'
import AdminForm from './AdminForm'
import TabNavigation from './TabNavigation'
import { DURATION_FIELDS, categoriesOf, describeDuration, describeEffects, effectsFields, withEffects } from './effects'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Card, Opens, Panel, RetireButton, Waiting } from './ui'

const TABS = [
  { id: 'items', label: 'Items' },
  { id: 'cities', label: 'Cities' },
  { id: 'tags', label: 'Tags' },
  { id: 'map', label: 'Map' },
]

export default function World() {
  const [tab, setTab] = useState('items')
  return (
    <>
      <TabNavigation tabs={TABS} activeTab={tab} onTabChange={setTab} />
      {tab === 'items' && <Items />}
      {tab === 'cities' && <Cities />}
      {tab === 'tags' && <Tags />}
      {tab === 'map' && <MapEdges />}
    </>
  )
}

/** Sends a change, then loads `result` again. */
function useSend(result) {
  const api = useAdminApi()
  return async (method, path, body) => {
    await api(path, { method, body })
    await result.reload()
  }
}

// ============================================================

/** @param {Array<object>} cities - Retired ones are left out, unless the item is sold there */
const itemFields = (cities, item) => [
  { name: 'base_price', label: 'Base price', type: 'number', step: 1, min: 0, max: 1000000 },
  { name: 'tags', label: 'Categories', type: 'list', help: 'Separated by commas, such as: Food, Luxury Goods. Tags and market events can affect a whole category.' },
  { name: 'components', label: 'Components', type: 'list', help: 'Separated by commas. For planned crafting recipes. They have no effect yet.' },
  {
    name: 'only_sold_in', label: 'Only sold in', type: 'select', none: 'Every city',
    options: cities.filter((c) => c.active || c.id === item?.only_sold_in).map((c) => ({ value: c.id, label: c.name })),
    help: 'Players can sell the item in every city, but only buy it in this one.',
  },
]

function Items() {
  const items = useAdminData('/items')
  const cities = useAdminData('/cities')
  const send = useSend(items)
  if (!items.data || !cities.data) return <Waiting on={[items, cities]} />
  const seller = (item) => cities.data.find((c) => c.id === item.only_sold_in)
  return (
    <Panel title="Items" help="Items can't be renamed. To change a name, retire the item and add a new one.">
      <Opens label="Add an item" variant="primary">
        {(close) => (
          <AdminForm
            fields={[{ name: 'name', label: 'Name', maxLength: 100, help: 'This can\'t be changed later.' }, ...itemFields(cities.data)]}
            submitLabel="Add item" onCancel={close}
            onSubmit={async (body) => { await send('POST', '/items', body); close() }}
          />
        )}
      </Opens>
      {items.data.map((item) => (
        <Card
          key={item.id}
          title={item.name}
          badges={[!item.active && 'Retired']}
          actions={(
            <>
              <Opens label="Edit item">
                {(close) => <AdminForm fields={itemFields(cities.data, item)} initial={item} submitLabel="Save item" onCancel={close} onSubmit={async (body) => { await send('PUT', `/items/${item.id}`, body); close() }} />}
              </Opens>
              <RetireButton
                active={item.active}
                message={`Players can still hold and sell ${item.name}, but not buy it. Its prices stop moving. Factories that make it keep running.`}
                onChange={(active) => send('PUT', `/items/${item.id}/active`, { active })}
              />
            </>
          )}
        >
          <p>Base price {item.base_price}. {item.tags?.length > 0 ? item.tags.join(', ') : 'No category'}.{seller(item) && ` Only sold in ${seller(item).name}.`}</p>
        </Card>
      ))}
    </Panel>
  )
}

// ============================================================

const CITY_FIELDS = [
  { name: 'name', label: 'Name', maxLength: 100 },
  { name: 'x', label: 'Map position, x', type: 'number', min: -1000, max: 1000 },
  { name: 'y', label: 'Map position, y', type: 'number', min: -1000, max: 1000 },
  { name: 'size', label: 'Size', type: 'number', min: 0.1, max: 100, help: 'A city of size 2 holds twice as much as one of size 1, so trades move its prices half as far. Size doesn\'t change where prices settle.' },
  { name: 'volatility', label: 'Volatility', type: 'number', min: 0, max: 1, help: 'From 0 to 1. What the city makes changes at random by up to this share each day: 0.2 is up to 20%.' },
]
const cityBody = ({ x, y, ...city }) => ({ ...city, location: { x, y } })

function Cities() {
  const cities = useAdminData('/cities')
  const tags = useAdminData('/city-tags')
  const send = useSend(cities)
  if (!cities.data || !tags.data) return <Waiting on={[cities, tags]} />
  return (
    <Panel title="Cities">
      <Opens label="Add a city" variant="primary">
        {(close) => (
          <AdminForm fields={CITY_FIELDS} initial={{ size: 1, volatility: 0.1 }} submitLabel="Add city" onCancel={close} onSubmit={async (v) => { await send('POST', '/cities', cityBody(v)); close() }} />
        )}
      </Opens>
      {cities.data.map((city) => <City key={city.id} city={city} tags={tags.data} send={send} />)}
    </Panel>
  )
}

function City({ city, tags, send }) {
  const assigned = (city.city_tag_assignments || []).filter((a) => !a.city_tags?.is_admin_override)
  const available = tags.filter((t) => t.active && !assigned.some((a) => a.tag_id === t.id))
  return (
    <Card
      title={city.name}
      badges={[!city.active && 'Retired']}
      actions={(
        <>
          <Opens label="Edit city">
            {(close) => (
              <AdminForm fields={CITY_FIELDS} initial={{ ...city, ...city.location }} submitLabel="Save city" onCancel={close} onSubmit={async (v) => { await send('PUT', `/cities/${city.id}`, cityBody(v)); close() }} />
            )}
          </Opens>
          <Opens label="Add a tag or event">
            {(close) => (
              <AdminForm
                fields={[{ name: 'tag_id', label: 'Tag', type: 'select', options: available.map((t) => ({ value: t.id, label: t.name })) }, ...DURATION_FIELDS]}
                initial={{ is_permanent: true }} submitLabel="Add tag" onCancel={close}
                onSubmit={async (body) => { await send('POST', '/city-tags/assignments', { ...body, city_id: city.id }); close() }}
              />
            )}
          </Opens>
          <RetireButton
            active={city.active}
            message="Players can't send ships there and its prices stop moving. Ships already on their way still trade. A city that is anyone's home port can't be retired."
            onChange={(active) => send('PUT', `/cities/${city.id}/active`, { active })}
          />
        </>
      )}
    >
      <p>At ({city.location?.x}, {city.location?.y}). Size {city.size}. Volatility {city.volatility}.</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {assigned.length === 0 && <li>No tags</li>}
        {assigned.map((a) => {
          const name = a.city_tags?.name ?? tags.find((t) => t.id === a.tag_id)?.name
          return (
            <li key={a.id} className="flex items-center gap-2 rounded-md bg-gray-100 py-1 pl-3 pr-1">
              {name} ({describeDuration(a)}{a.city_tags?.active === false && ', retired'})
              <ActionButton aria-label={`Remove ${name} from ${city.name}`} onAction={() => send('DELETE', `/city-tags/assignments/${a.id}`)}>Remove</ActionButton>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

// ============================================================

function Tags() {
  const tags = useAdminData('/city-tags')
  const items = useAdminData('/items')
  const send = useSend(tags)
  if (!tags.data || !items.data) return <Waiting on={[tags, items]} />

  const fields = [
    { name: 'name', label: 'Name', maxLength: 100 },
    { name: 'description', label: 'Description', type: 'textarea', maxLength: 500 },
    ...effectsFields(items.data),
    { name: 'can_be_permanent', label: 'Meant as a city trait', type: 'checkbox' },
    { name: 'can_be_event', label: 'Can happen as a random event', type: 'checkbox' },
  ]
  return (
    <Panel title="Tags" help={`Tags change how much a city makes and uses, and prices follow over the next few days. Effects of several tags add up, but supply and demand stay between 0.1 and 5. Events need larger effects than city traits, because they are short. Give them to cities under Cities. Item categories in use: ${categoriesOf(items.data).join(', ') || 'none'}.`}>
      <Opens label="Add a tag" variant="primary">
        {(close) => <AdminForm fields={fields} submitLabel="Add tag" onCancel={close} onSubmit={async (v) => { await send('POST', '/city-tags', withEffects(v)); close() }} />}
      </Opens>
      {tags.data.map((tag) => (
        <Card
          key={tag.id}
          title={tag.name}
          badges={[!tag.active && 'Retired', tag.can_be_permanent && 'City trait', tag.can_be_event && 'Random event']}
          actions={(
            <>
              <Opens label="Edit tag">
                {(close) => <AdminForm fields={fields} initial={{ ...tag, ...tag.effects }} submitLabel="Save tag" onCancel={close} onSubmit={async (v) => { await send('PUT', `/city-tags/${tag.id}`, withEffects(v)); close() }} />}
              </Opens>
              <RetireButton active={tag.active} message="It stops affecting prices, even in cities that have it, and no longer happens as an event." onChange={(active) => send('PUT', `/city-tags/${tag.id}/active`, { active })} />
            </>
          )}
        >
          <p>{tag.description}</p>
          <p>{describeEffects(tag.effects)}</p>
        </Card>
      ))}
    </Panel>
  )
}

// ============================================================

const MAP_FIELDS = [
  { name: 'x_min', label: 'Left edge (x)', type: 'number' },
  { name: 'x_max', label: 'Right edge (x)', type: 'number' },
  { name: 'y_min', label: 'Bottom edge (y)', type: 'number' },
  { name: 'y_max', label: 'Top edge (y)', type: 'number' },
]

function MapEdges() {
  const map = useAdminData('/map')
  const cities = useAdminData('/cities')
  const send = useSend(map)
  if (!map.data || !cities.data) return <Waiting on={[map, cities]} />
  const m = map.data
  const hidden = cities.data.filter(({ active, location: l }) => active && (l.x < m.x_min || l.x > m.x_max || l.y < m.y_min || l.y > m.y_max))
  return (
    <Panel title="Map" help="The coordinates at the edges of the map picture. Changing them moves every city's marker, but not travel times.">
      {hidden.length > 0 && <p className="text-sm text-red-700" role="alert">Outside the map, so players can't see them: {hidden.map((c) => c.name).join(', ')}</p>}
      <AdminForm fields={MAP_FIELDS} initial={m} submitLabel="Save map" onSubmit={(body) => send('PUT', '/map', body)} />
    </Panel>
  )
}
