import { useState } from 'react'
import TabNavigation from '../components/admin/TabNavigation'
import Overview from '../components/admin/Overview'
import Players from '../components/admin/Players'
import Market from '../components/admin/Market'
import World from '../components/admin/World'
import Settings from '../components/admin/Settings'
import Admins from '../components/admin/Admins'
import AuditLog from '../components/admin/AuditLog'
import { useAdminRole } from '../hooks/useAdminRole'

const SECTIONS = [
  { id: 'overview', label: 'Overview', Section: Overview },
  { id: 'players', label: 'Players', Section: Players },
  { id: 'market', label: 'Market', Section: Market },
  { id: 'world', label: 'World', Section: World },
  { id: 'settings', label: 'Settings', Section: Settings },
  { id: 'audit', label: 'Audit Log', Section: AuditLog },
  { id: 'admins', label: 'Admins', Section: Admins, superAdminOnly: true },
]

/** The admin panel. AdminRoute keeps other users out, and the backend checks every request. */
export default function Admin() {
  const [active, setActive] = useState('overview')
  const { role } = useAdminRole()
  const sections = SECTIONS.filter((s) => !s.superAdminOnly || role === 'super_admin')
  const { Section } = SECTIONS.find((s) => s.id === active)

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-800 mb-6">Admin Panel</h1>
      <TabNavigation tabs={sections} activeTab={active} onTabChange={setActive} />
      <div className="bg-white rounded-lg shadow p-6">
        <Section />
      </div>
    </main>
  )
}
