import { describeTrade } from '../../lib/tradeHistory'
import { formatArrival } from '../../lib/gameClock'
import { formatGold } from '../../lib/formatters'

const COLORS = {
  PENDING: 'bg-yellow-100 text-yellow-800',
  EXECUTING: 'bg-blue-100 text-blue-700',
  COMPLETED: 'bg-green-100 text-green-700',
  FAILED: 'bg-red-100 text-red-700',
}

export default function TradeTable({ trades, clock }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-gray-600">
            {['Ship', 'To', 'Cargo', 'Gold', 'Status', 'Arrival'].map((title) => <th key={title} className="py-2 px-3 font-medium">{title}</th>)}
          </tr>
        </thead>
        <tbody>
          {trades.map((trade) => {
            const { isReturn, status, lines, gold, reason } = describeTrade(trade)
            return (
              <tr key={trade.id} className="border-b hover:bg-gray-50 align-top text-gray-700">
                <td className="py-2 px-3 text-gray-800">{trade.ships?.name ?? '—'}</td>
                <td className="py-2 px-3">{trade.cities?.name ?? '—'}{isReturn && ' (home)'}</td>
                <td className="py-2 px-3">
                  {lines.map((line, i) => <p key={i} className={reason ? 'text-gray-400' : ''}>{line}</p>)}
                  {reason && <p className="text-red-700">{reason}</p>}
                </td>
                <td className={`py-2 px-3 whitespace-nowrap ${gold > 0 ? 'text-green-700' : gold < 0 ? 'text-red-700' : ''}`}>
                  {gold !== null && `${gold > 0 ? '+' : gold < 0 ? '−' : ''}${formatGold(Math.abs(gold))}`}
                </td>
                <td className="py-2 px-3">
                  <span className={`text-xs px-2 py-0.5 rounded font-medium whitespace-nowrap ${COLORS[trade.status]}`}>{status}</span>
                </td>
                <td className="py-2 px-3 text-gray-500 text-xs">{formatArrival(clock, trade.arrives_on_day)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
