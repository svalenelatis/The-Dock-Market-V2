import { useAuth } from '../../contexts/AuthContext'
import AdminForm from './AdminForm'
import { useAdminApi, useAdminData } from './useAdmin'
import { ActionButton, Card, Panel, Waiting } from './ui'

const ROLE = { name: 'role', label: 'Role', type: 'select', options: [{ value: 'admin', label: 'Admin' }, { value: 'super_admin', label: 'Super admin' }] }

export default function Admins() {
  const api = useAdminApi()
  const { user } = useAuth()
  const admins = useAdminData('/admins')
  if (!admins.data) return <Waiting on={[admins]} />

  async function send(method, path, body) {
    await api(path, { method, body })
    await admins.reload()
  }

  return (
    <Panel title="Admins" help="Admins can do everything in this panel, including resetting the game. Super admins can also change this list. You can't change yourself.">
      {admins.data.map((a) => (
        <Card
          key={a.id}
          title={a.email}
          badges={[a.role === 'super_admin' ? 'Super admin' : 'Admin', a.id === user?.id && 'You']}
          actions={a.id !== user?.id && (
            <>
              {a.role === 'admin'
                ? <ActionButton confirm={{ title: 'Make super admin?', message: `${a.email} will be able to add and remove admins, including you.` }} onAction={() => send('PUT', `/admins/${a.id}`, { role: 'super_admin' })}>Make super admin</ActionButton>
                : <ActionButton onAction={() => send('PUT', `/admins/${a.id}`, { role: 'admin' })}>Make admin</ActionButton>}
              <ActionButton variant="danger" confirm={{ title: 'Remove this admin?', message: `${a.email} stays a player.` }} onAction={() => send('DELETE', `/admins/${a.id}`)}>Remove admin</ActionButton>
            </>
          )}
        />
      ))}
      <AdminForm
        inline clears submitLabel="Add admin" initial={{ role: 'admin' }}
        fields={[{ name: 'email', label: 'Email of an existing player' }, ROLE]}
        onSubmit={(body) => send('POST', '/admins', body)}
      />
    </Panel>
  )
}
