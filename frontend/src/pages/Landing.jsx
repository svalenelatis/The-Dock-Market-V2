import { Link } from 'react-router-dom'

const FEATURES = [
  { title: 'Trade Goods', text: 'Buy low and sell high across many cities, where prices change every game day.' },
  { title: 'Send Your Ship', text: 'Fill the hold, choose a city and set sail. Prices may have moved by the time you arrive.' },
  { title: 'Run a Factory', text: 'You start with a factory that makes goods to sell every game day.' },
]

/**
 * Public landing page for Dock Market.
 * Provides navigation to auth and market pages.
 */
export default function Landing() {
  return (
    <div className="min-h-screen bg-gray-100">
      <div className="max-w-4xl mx-auto px-4 py-16 flex flex-col items-center text-center">
        <h1 className="text-5xl font-bold text-blue-900 mb-4">Dock Market</h1>
        <p className="text-xl text-gray-600 mb-8">
          A naval trading simulator. Buy, sell and sail your way to fortune.
        </p>

        <div className="flex gap-4 mb-16">
          <Link
            to="/auth"
            className="px-6 py-3 bg-blue-600 text-white font-semibold rounded-lg shadow hover:bg-blue-700 transition"
          >
            Get Started
          </Link>
          <Link
            to="/market"
            className="px-6 py-3 border-2 border-blue-600 text-blue-700 font-semibold rounded-lg bg-white hover:bg-blue-50 transition"
          >
            View Market
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-left">
          {FEATURES.map(({ title, text }) => (
            <div key={title} className="bg-white border-t-4 border-blue-600 rounded-lg shadow p-6">
              <h3 className="text-lg font-semibold text-blue-900 mb-2">{title}</h3>
              <p className="text-gray-600 text-sm">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
