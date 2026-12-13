import { Link } from 'react-router-dom'

/**
 * Public landing page for Dock Market.
 * Provides navigation to auth and market pages.
 */
export default function Landing() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-900 to-blue-700 text-white">
      <div className="max-w-4xl mx-auto px-4 py-16 flex flex-col items-center text-center">
        <h1 className="text-5xl font-bold mb-4">Dock Market</h1>
        <p className="text-xl text-blue-200 mb-8">
          A naval trading simulator. Buy, sell and sail your way to fortune.
        </p>

        <div className="flex gap-4 mb-16">
          <Link
            to="/auth"
            className="px-6 py-3 bg-white text-blue-900 font-semibold rounded-lg hover:bg-blue-50 transition"
          >
            Get Started
          </Link>
          <Link
            to="/market"
            className="px-6 py-3 border border-white rounded-lg hover:bg-white/10 transition"
          >
            View Market
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-left">
          <div className="bg-white/10 rounded-lg p-6">
            <h3 className="text-lg font-semibold mb-2">Trade Goods</h3>
            <p className="text-blue-200 text-sm">
              Buy low and sell high across many cities, where prices change every game day.
            </p>
          </div>
          <div className="bg-white/10 rounded-lg p-6">
            <h3 className="text-lg font-semibold mb-2">Send Your Ship</h3>
            <p className="text-blue-200 text-sm">
              Fill the hold, choose a city and set sail. Prices may have moved by the time you arrive.
            </p>
          </div>
          <div className="bg-white/10 rounded-lg p-6">
            <h3 className="text-lg font-semibold mb-2">Run a Factory</h3>
            <p className="text-blue-200 text-sm">
              You start with a factory that makes goods to sell every game day.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
