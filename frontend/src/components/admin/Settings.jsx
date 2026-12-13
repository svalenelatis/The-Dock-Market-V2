import AdminForm from './AdminForm'
import { useAdminApi, useAdminData } from './useAdmin'
import { Panel, Waiting } from './ui'

const SIMPLE = [
  { key: 'random_tag_chance', title: 'Random events', label: 'Chance per city, each day', help: 'From 0 (never) to 1 (every day).', min: 0, max: 1 },
  { key: 'normal_stock', title: 'Market size', label: 'Normal stock of each item in a city of size 1', help: 'From 50 to 10,000,000. Raise it when there are more players or bigger ships, or trades will move prices too far to make a profit. Prices don\'t jump when it changes.', min: 50, max: 10000000, step: 1 },
  { key: 'ship_speed_scalar', title: 'Ship speed', label: 'Multiply every ship\'s speed by', help: 'From 0.1 to 10. 1 is normal. It applies the next time a ship leaves a port.', min: 0.1, max: 10 },
  { key: 'max_trade_actions', title: 'Trade size', label: 'Most buys and sells in one trade', help: 'At least 1.', min: 1, step: 1 },
]

export default function Settings() {
  const api = useAdminApi()
  const settings = useAdminData('/settings')
  const items = useAdminData('/items')
  const clock = useAdminData('/clock')
  if (!settings.data || !items.data || !clock.data) return <Waiting on={[settings, items, clock]} />

  async function save(key, value) {
    await api(`/settings/${key}`, { method: 'PUT', body: { value } })
    await settings.reload()
  }

  async function saveDayLength(values) {
    await api('/clock/day-length', { method: 'PUT', body: values })
    await clock.reload()
  }

  const { starting_gold, first_ship, first_factory } = settings.data.starting_player_state
  // Saved names that are no longer items stay listed, so they can be unticked
  const choices = (saved) => [...new Set([...items.data.filter((i) => i.active).map((i) => i.name), ...saved])].map((name) => ({ value: name, label: name }))

  return (
    <>
      <Panel title="Day length">
        <AdminForm
          fields={[{ name: 'minutes', label: 'Minutes in a game day', type: 'number', step: 1, min: 1, max: 43200, help: '1440 is one real day. Time already spent in the current day still counts.' }]}
          initial={{ minutes: clock.data.clock.day_length_minutes }}
          submitLabel="Save day length"
          onSubmit={saveDayLength}
        />
      </Panel>

      {SIMPLE.map(({ key, title, ...field }) => (
        <Panel key={key} title={title}>
          <AdminForm fields={[{ name: 'value', type: 'number', ...field }]} initial={{ value: settings.data[key] }} submitLabel={`Save ${title.toLowerCase()}`} onSubmit={({ value }) => save(key, value)} />
        </Panel>
      ))}

      <Panel title="New players" help="What a player gets when they finish onboarding.">
        <AdminForm
          fields={[
            { name: 'starting_gold', label: 'Gold', type: 'number', step: 1, min: 0, max: 999999999 },
            { name: 'speed', label: 'Ship speed', type: 'number', step: 1, min: 1, max: 100 },
            { name: 'cargo_capacity', label: 'Ship cargo space', type: 'number', step: 1, min: 1, max: 1000 },
            { name: 'possible_outputs', label: 'Their factory makes one of', type: 'checkboxes', options: choices(first_factory.possible_outputs), help: 'Picked at random. Choose at least one.' },
            { name: 'output_quantity', label: 'How many it makes each day', type: 'number', step: 1, min: 1, max: 10000 },
            { name: 'possible_inputs', label: 'Their factory may need', type: 'checkboxes', options: choices(first_factory.possible_inputs), help: 'If any are chosen, it needs 1 or 2 of them at random, 1 to 3 of each. New players may not be able to get them.' },
          ]}
          initial={{ starting_gold, ...first_ship, ...first_factory }}
          submitLabel="Save new players"
          onSubmit={({ starting_gold: gold, speed, cargo_capacity, ...factory }) =>
            save('starting_player_state', { starting_gold: gold, first_ship: { speed, cargo_capacity }, first_factory: factory })}
        />
      </Panel>
    </>
  )
}
