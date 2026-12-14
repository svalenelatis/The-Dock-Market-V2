import { useFactories } from '../hooks/useGameData'
import Loaded from '../components/Loaded'

/**
 * Factories page — displays the current player's factories and shops with
 * operating costs and production output.
 */
export default function Factories() {
  const factories = useFactories()
  return <Loaded queries={[factories]}>{() => <FactoryList factories={factories.data} />}</Loaded>
}

function FactoryList({ factories }) {
  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-800 mb-6">Your Factories</h1>

      {factories.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center">
          <p className="text-gray-500">You don't have any factories yet.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {factories.map((factory) => (
            <FactoryCard key={factory.id} factory={factory} />
          ))}
        </div>
      )}
    </main>
  )
}

/**
 * Individual factory card showing type, status, costs, and production.
 */
function FactoryCard({ factory }) {
  const { factory_type, input_requirements, output_production, active } = factory

  const inputs = Array.isArray(input_requirements) ? input_requirements : []
  const output = output_production?.item ? output_production : null

  return (
    <div className="bg-white rounded-lg shadow overflow-hidden">
      {/* Factory header */}
      <div className="p-5 border-b border-gray-100">
        <div className="flex items-center justify-between">
          {/* A starting factory is named after what it makes; bought buildings have their own names */}
          <h2 className="text-lg font-semibold text-gray-800">{factory_type === output?.item ? `${factory_type} Factory` : factory_type}</h2>
          <span
            className={`text-xs font-medium px-2 py-1 rounded ${
              active
                ? 'bg-green-100 text-green-700'
                : 'bg-gray-100 text-gray-500'
            }`}
          >
            {active ? 'Active' : 'Inactive'}
          </span>
        </div>
      </div>

      {/* Costs & Production — side by side */}
      <div className="p-5">
        <div className="grid grid-cols-2 gap-4">
          {/* Input costs */}
          <div>
            <h3 className="text-sm font-medium text-gray-600 mb-2">Operating Costs</h3>
            {inputs.length === 0 ? (
              <p className="text-sm text-gray-400 italic">No input required</p>
            ) : (
              <ul className="space-y-1">
                {inputs.map((input, i) => (
                  <li key={i} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">{input.item}</span>
                    <span className="text-red-600 font-medium">-{input.quantity}/day</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Output production */}
          <div>
            <h3 className="text-sm font-medium text-gray-600 mb-2">Production</h3>
            {output ? (
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-700">{output.item}</span>
                <span className="text-green-600 font-medium">+{output.quantity}/day</span>
              </div>
            ) : (
              <p className="text-sm text-gray-400 italic">No output configured</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
