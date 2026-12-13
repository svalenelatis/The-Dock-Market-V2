// Every status a ship can have
const STATUSES = {
  READY: { label: 'Docked', color: 'bg-green-100 text-green-700' },
  TRAVELING: { label: 'Sailing', color: 'bg-blue-100 text-blue-700' },
  RETURNING: { label: 'Heading home', color: 'bg-yellow-100 text-yellow-800' },
}

export default function ShipStatus({ status }) {
  const { label, color } = STATUSES[status] ?? { label: status, color: 'bg-gray-100 text-gray-600' }
  return <span className={`text-xs px-2 py-1 rounded font-medium ${color}`}>{label}</span>
}
