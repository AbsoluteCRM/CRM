import { useState } from 'react'
import { Trash2, UserCheck, UserX, Users } from 'lucide-react'

import {
  Avatar,
  Badge,
  Btn,
  Card,
  EmptyState,
  Modal,
  SearchInput,
  SelectInput,
  StatusBadge,
} from '#/components/crm/ui'
import { cn } from '#/lib/utils'
import type { TeamMember } from '#/integrations/teams/teams'
import type { OrgRole } from '#/integrations/organization/permissions'

// Kept local so the component (and its story) doesn't pull in the env-validating org context via the mock store.
const ROLE_LABEL: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Manager',
  dispatcher: 'Dispatcher',
  worker: 'Contractor',
}

/** What owners and admins can do to someone's access from the list. */
export type MemberAccessActions = {
  setStatus: (
    memberId: string,
    status: 'active' | 'disabled',
  ) => Promise<boolean>
  remove: (memberId: string) => Promise<boolean>
  busy: boolean
}

type Confirm = { member: TeamMember; action: 'disable' | 'enable' | 'remove' }

export default function MembersTab({
  members,
  isLoading,
  error,
  access,
  myMemberId = null,
  onOpen,
}: {
  members: Array<TeamMember>
  isLoading: boolean
  error: Error | null
  /** Shows Disable / Re-enable / Remove. Owners' rows and your own are left out. */
  access?: MemberAccessActions
  myMemberId?: string | null
  /** Opens a member's profile when their name is clicked. */
  onOpen?: (memberId: string) => void
}) {
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const manageable = (m: TeamMember) =>
    access !== undefined && m.role !== 'owner' && m.id !== myMemberId
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'all' | OrgRole>('all')
  const order: Array<OrgRole> = ['owner', 'admin', 'dispatcher', 'worker']
  const rows = members
    .filter(
      (m) =>
        (role === 'all' || m.role === role) &&
        `${m.display_name} ${m.email ?? ''}`
          .toLowerCase()
          .includes(q.toLowerCase()),
    )
    .sort(
      (a, b) =>
        order.indexOf(a.role) - order.indexOf(b.role) ||
        a.display_name.localeCompare(b.display_name),
    )
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-(--line) p-4">
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder="Search team"
          className="w-full sm:w-72"
        />
        <SelectInput
          value={role}
          onChange={(e) => setRole(e.target.value as 'all' | OrgRole)}
          className="w-44"
          aria-label="Role"
        >
          <option value="all">All roles</option>
          {(Object.keys(ROLE_LABEL) as Array<OrgRole>).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </SelectInput>
      </div>
      {error ? (
        <p role="alert" className="p-5 text-sm text-red-600">
          Couldn&apos;t load the team: {error.message}
        </p>
      ) : isLoading ? (
        <p className="p-5 text-sm text-(--ink-3)">Loading team...</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No team members found"
          body="Try a different search or role filter."
        />
      ) : (
        <div className="crm-scroll overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
                <th className="px-5 py-3">Name</th>
                <th className="px-3 py-3">Role</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-5 py-3">Contact</th>
                {access && (
                  <th className="px-5 py-3 text-right">
                    <span className="sr-only">Access</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr
                  key={m.id}
                  className={cn(
                    'border-t border-(--line)',
                    m.status === 'disabled' && 'opacity-60',
                  )}
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar
                        name={m.display_name}
                        color={m.color ?? undefined}
                        size={36}
                      />
                      {onOpen ? (
                        <button
                          type="button"
                          className="cursor-pointer text-left font-bold hover:underline"
                          onClick={() => onOpen(m.id)}
                        >
                          {m.display_name}
                        </button>
                      ) : (
                        <p className="font-bold">{m.display_name}</p>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <Badge
                      tone={
                        m.role === 'owner'
                          ? 'dark'
                          : m.role === 'worker'
                            ? 'gray'
                            : 'lime'
                      }
                    >
                      {ROLE_LABEL[m.role]}
                    </Badge>
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={m.status} />
                  </td>
                  <td className="px-5 py-3">
                    <p>{m.email ?? '—'}</p>
                    <p className="text-xs text-(--ink-3)">{m.phone ?? ''}</p>
                  </td>
                  {access && (
                    <td className="px-5 py-3">
                      {manageable(m) && (
                        <div className="flex justify-end gap-2">
                          {m.status === 'active' && (
                            <Btn
                              size="sm"
                              variant="outline"
                              icon={UserX}
                              disabled={access.busy}
                              onClick={() =>
                                setConfirm({ member: m, action: 'disable' })
                              }
                            >
                              Disable
                            </Btn>
                          )}
                          {m.status === 'disabled' && (
                            <Btn
                              size="sm"
                              variant="outline"
                              icon={UserCheck}
                              disabled={access.busy}
                              onClick={() =>
                                setConfirm({ member: m, action: 'enable' })
                              }
                            >
                              Re-enable
                            </Btn>
                          )}
                          <Btn
                            size="sm"
                            variant="danger"
                            icon={Trash2}
                            disabled={access.busy}
                            aria-label={`Remove ${m.display_name}`}
                            onClick={() =>
                              setConfirm({ member: m, action: 'remove' })
                            }
                          >
                            Remove
                          </Btn>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirm && access && (
        <ConfirmAccess
          confirm={confirm}
          busy={access.busy}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            const { member, action } = confirm
            const ok =
              action === 'remove'
                ? await access.remove(member.id)
                : await access.setStatus(
                    member.id,
                    action === 'disable' ? 'disabled' : 'active',
                  )
            if (ok) setConfirm(null)
          }}
        />
      )}
    </Card>
  )
}

const CONFIRM_TEXT = {
  disable: {
    title: (n: string) => `Disable ${n}?`,
    body: 'For a suspension or when someone leaves. They lose access to the company right away and drop off the availability board. Their jobs, hours and history stay, and you can re-enable them later. If they won’t be back, also move them off their crew in Crew builder.',
    button: 'Disable',
  },
  enable: {
    title: (n: string) => `Re-enable ${n}?`,
    body: 'They get their access back with the same role.',
    button: 'Re-enable',
  },
  remove: {
    title: (n: string) => `Remove ${n} for good?`,
    body: 'This deletes them from the team and can’t be undone. Someone with clock-ins or visit times on record can’t be removed; disable them instead, which keeps their history.',
    button: 'Remove',
  },
}

function ConfirmAccess({
  confirm,
  busy,
  onClose,
  onConfirm,
}: {
  confirm: Confirm
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  const text = CONFIRM_TEXT[confirm.action]
  return (
    <Modal
      open
      onClose={onClose}
      width={460}
      title={text.title(confirm.member.display_name)}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            variant={confirm.action === 'enable' ? 'primary' : 'danger'}
            disabled={busy}
            onClick={onConfirm}
          >
            {text.button}
          </Btn>
        </>
      }
    >
      <p className="text-sm text-(--ink-2)">{text.body}</p>
    </Modal>
  )
}
