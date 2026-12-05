import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import {
  BadgeCheck,
  Clock,
  Mail,
  Phone,
  Plus,
  Star,
  UserPlus,
  X,
} from 'lucide-react'

import { useRole } from '#/integrations/organization/use-role'
import { useOrganization } from '#/integrations/organization/context'
import {
  ROLE_DESCRIPTION,
  ROLE_LABEL,
  can as orgCan,
} from '#/integrations/organization/permissions'
import type { OrgRole } from '#/integrations/organization/permissions'
import PageShell from '#/components/crm/PageShell'
import {
  Avatar,
  Badge,
  Btn,
  Card,
  CardHeader,
  Drawer,
  Field,
  Modal,
  Progress,
  SelectInput,
  StatusBadge,
  Tabs,
  TextInput,
} from '#/components/crm/ui'
import { toast } from '#/lib/toast'
import { addDays, fmtDate, fmtTime, todayISO } from '#/components/crm/format'
import InvitationDelivery from '#/components/team/InvitationDelivery'
import CrewBuilder, { ArchivedCrews } from '#/components/team/CrewBuilder'
import { ServiceAreasSection } from '#/components/service-areas/ServiceAreasSection'
import MembersTab from '#/components/team/MembersTab'
import {
  useArchivedCrews,
  useCrewMutations,
  useCrews,
} from '#/integrations/crews/crews'
import {
  useInviteTeamMember,
  useMemberMutations,
  useMyMember,
  useTeamMembers,
  useTeamPerformance,
} from '#/integrations/teams/teams'
import {
  useAvailabilityMutations,
  useTimeOff,
} from '#/integrations/teams/availability'
import type { TimeOff } from '#/integrations/teams/availability'
import { useCompanySettings } from '#/integrations/settings/settings'
import {
  AvailabilityBoard,
  DAYS_SHOWN,
  MyAvailability,
} from '#/components/team/Availability'
import {
  DAY_STATE_STYLE,
  KIND_LABEL,
  WEEKDAY_SHORT,
  hhmm,
} from '#/components/team/availability-utils'
import type {
  InviteRole,
  MemberPerformance,
  TeamMember,
} from '#/integrations/teams/teams'
import { cn } from '#/lib/utils'

export const Route = createFileRoute('/_authed/teams')({
  component: TeamsPage,
})

type Tab = 'members' | 'crews' | 'availability' | 'performance'
function TeamsPage() {
  const access = useRole()
  const { organization } = useOrganization()
  const canInvite =
    organization !== null && orgCan.manageTeam(organization.role)
  const team = useTeamMembers()
  const crews = useCrews()
  const crewActions = useCrewMutations()
  const [tab, setTab] = useState<Tab>('members')
  const [inviting, setInviting] = useState(false)
  const [profile, setProfile] = useState<string | null>(null)
  const editable = access.can('manageTeam')
  const archivedCrews = useArchivedCrews(editable)
  const isWorker = access.role === 'worker'
  const today = todayISO()
  const timeOff = useTimeOff(today, addDays(today, DAYS_SHOWN + 60))
  const company = useCompanySettings()
  const hours = company.data?.settings.business_hours
  const { me } = useMyMember()
  const availabilityActions = useAvailabilityMutations()
  const pendingRequests = (timeOff.data ?? []).filter(
    (x) => x.status === 'pending',
  ).length
  const realMembers = team.data ?? []
  const realCrews = crews.data ?? []
  const realActive = realMembers.filter((m) => m.status === 'active')
  const outToday = new Set(
    (timeOff.data ?? [])
      .filter(
        (x) =>
          x.status === 'approved' &&
          x.start_date <= today &&
          x.end_date >= today,
      )
      .map((x) => x.member_id),
  )
  const performance = useTeamPerformance(!isWorker && access.can('viewTeam'))
  const memberActions = useMemberMutations()
  const perf = performance.data?.byId
  const rated = realActive
    .map((m) => perf?.get(m.id)?.rating)
    .filter((r): r is number => typeof r === 'number')
  const profileMember = realMembers.find((m) => m.id === profile)

  if (isWorker) {
    return (
      <PageShell
        kicker="Workforce"
        title="My availability"
        subtitle="Your schedule for the next two weeks. Request sick days and other time off here."
      >
        {me ? (
          <MyAvailability
            me={me}
            timeOff={timeOff.data ?? []}
            hours={hours}
            actions={availabilityActions}
          />
        ) : (
          <p role="status" className="py-10 text-center text-sm text-(--ink-3)">
            {team.isLoading
              ? 'Loading…'
              : 'We couldn’t find your team profile.'}
          </p>
        )}
      </PageShell>
    )
  }

  return (
    <PageShell
      kicker="Workforce"
      title="Team"
      subtitle="Manage employees, build crews, track availability, and see how everyone is performing."
      allowed={access.can('viewTeam')}
      section="Team"
      actions={
        editable && (
          <>
            {canInvite && (
              <Btn icon={UserPlus} onClick={() => setInviting(true)}>
                Invite member
              </Btn>
            )}
          </>
        )
      }
    >
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            label: 'Team members',
            value: realActive.length,
            sub: `${realMembers.filter((m) => m.status === 'invited').length} invited`,
          },
          {
            label: 'Crews',
            value: realCrews.filter((c) => c.crew_members.length).length,
            sub: `${realCrews.filter((c) => !c.crew_members.length).length} without members`,
          },
          {
            label: 'Out today',
            value: realActive.filter((m) => outToday.has(m.id)).length,
            sub:
              pendingRequests > 0
                ? `${pendingRequests} time-off request${pendingRequests === 1 ? '' : 's'} waiting`
                : 'Sick, vacation, or personal time',
          },
          {
            label: 'Avg. rating',
            value: rated.length
              ? (rated.reduce((s, r) => s + r, 0) / rated.length).toFixed(1)
              : '—',
            sub: rated.length
              ? `Customer feedback · ${rated.length} rated`
              : performance.isPending
                ? 'Loading…'
                : 'No ratings yet',
          },
        ].map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-xs font-semibold text-(--ink-3)">{k.label}</p>
            <p className="crm-display mt-1 text-2xl font-semibold">{k.value}</p>
            <p className="mt-0.5 text-xs text-(--ink-3)">{k.sub}</p>
          </Card>
        ))}
      </div>

      <Tabs
        className="mb-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'members', label: 'Team list', count: team.data?.length },
          { value: 'crews', label: 'Crew builder', count: realCrews.length },
          {
            value: 'availability',
            label: 'Availability',
            count: pendingRequests || undefined,
          },
          { value: 'performance', label: 'Performance' },
        ]}
      />

      {tab === 'members' && (
        <MembersTab
          members={team.data ?? []}
          isLoading={team.isLoading}
          error={team.error}
          myMemberId={me?.id ?? null}
          onOpen={setProfile}
          access={
            editable
              ? {
                  busy: memberActions.busy,
                  remove: async (id) => {
                    const name = realMembers.find((m) => m.id === id)
                    const ok = await memberActions.remove(id)
                    if (ok) toast(`${name?.display_name ?? 'Member'} removed`)
                    return ok
                  },
                  setStatus: async (id, status) => {
                    const name =
                      realMembers.find((m) => m.id === id)?.display_name ??
                      'Member'
                    const ok = await memberActions.update(id, { status })
                    if (ok)
                      toast(
                        status === 'disabled'
                          ? `${name} is disabled`
                          : `${name} is active again`,
                        status === 'disabled' ? 'info' : 'success',
                      )
                    return ok
                  },
                }
              : undefined
          }
        />
      )}
      {tab === 'crews' && (
        // One shrinkable column, so a wide crew board scrolls inside the page
        // width instead of stretching the page.
        <div className="grid grid-cols-1 gap-5">
          <CrewBuilder
            members={realMembers}
            crews={crews.data}
            crewsLoading={crews.isLoading}
            crewsError={crews.error}
            editable={editable}
            actions={crewActions}
            today={today}
            timeOff={timeOff.data ?? []}
            hours={hours}
          />
          {editable && (
            <ArchivedCrews
              crews={archivedCrews.data ?? []}
              editable={editable}
              actions={crewActions}
            />
          )}
          <ServiceAreasSection />
        </div>
      )}
      {tab === 'availability' && (
        <AvailabilityBoard
          members={realMembers}
          timeOff={timeOff.data ?? []}
          hours={hours}
          myMemberId={me?.id ?? null}
          canManage={editable}
          actions={availabilityActions}
        />
      )}
      {tab === 'performance' && (
        <PerformanceTab
          members={realActive}
          performance={perf}
          days={performance.data?.days ?? 90}
          isLoading={performance.isPending}
          error={performance.error}
          onOpen={setProfile}
        />
      )}

      {inviting && <InviteModal onClose={() => setInviting(false)} />}
      {profileMember && (
        <MemberProfile
          member={profileMember}
          performance={perf?.get(profileMember.id)}
          days={performance.data?.days ?? 90}
          timeOff={timeOff.data ?? []}
          canEditRole={
            editable &&
            profileMember.id !== me?.id &&
            profileMember.role !== 'owner'
          }
          canEditCerts={
            editable &&
            (profileMember.role !== 'owner' || access.role === 'owner')
          }
          canSeeTimeOffTab={editable}
          actions={memberActions}
          onClose={() => setProfile(null)}
          onAddTimeOff={() => {
            setProfile(null)
            setTab('availability')
          }}
        />
      )}
    </PageShell>
  )
}

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------

const NO_WORK = { jobs: 0, hours: 0, rating: null, crewName: null }

function PerformanceTab({
  members,
  performance,
  days,
  isLoading,
  error,
  onOpen,
}: {
  members: Array<TeamMember>
  performance: Map<string, MemberPerformance> | undefined
  days: number
  isLoading: boolean
  error: { message: string } | null
  onOpen: (id: string) => void
}) {
  const [sort, setSort] = useState<'jobs' | 'hours' | 'rating'>('jobs')
  const rows = members
    .filter((m) => m.role === 'worker')
    .map((m) => ({ m, ...(performance?.get(m.id) ?? NO_WORK) }))
    .sort((a, b) =>
      sort === 'rating' ? (b.rating ?? 0) - (a.rating ?? 0) : b[sort] - a[sort],
    )
  const maxJobs = Math.max(1, ...rows.map((r) => r.jobs))
  const maxHours = Math.max(1, ...rows.map((r) => r.hours))
  return (
    <Card>
      <CardHeader
        title={`Performance · last ${days} days`}
        subtitle="Jobs and hours come from completed visits on jobs assigned to each person’s crew."
        action={
          <SelectInput
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            className="w-44"
            aria-label="Sort by"
          >
            <option value="jobs">Jobs completed</option>
            <option value="hours">Hours worked</option>
            <option value="rating">Rating</option>
          </SelectInput>
        }
      />
      {error ? (
        <p role="alert" className="p-5 text-sm text-red-600">
          Couldn&apos;t load performance: {error.message}
        </p>
      ) : isLoading ? (
        <p className="p-5 text-sm text-(--ink-3)">Loading performance…</p>
      ) : rows.length === 0 ? (
        <p className="p-5 text-sm text-(--ink-3)">No active contractors yet.</p>
      ) : (
        <div className="crm-scroll overflow-x-auto p-2">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
                <th className="px-3 py-3">Team member</th>
                <th className="px-3 py-3">Jobs completed</th>
                <th className="px-3 py-3">Hours worked</th>
                <th className="px-3 py-3">Customer rating</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr
                  key={r.m.id}
                  onClick={() => onOpen(r.m.id)}
                  className="cursor-pointer border-t border-(--line) hover:bg-(--cream)"
                >
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <span className="w-5 text-center text-xs font-bold text-(--ink-3)">
                        {i + 1}
                      </span>
                      <Avatar
                        name={r.m.display_name}
                        color={r.m.color ?? undefined}
                        size={32}
                      />
                      <div>
                        <p className="flex items-center gap-1.5 font-bold">
                          {r.m.display_name}
                        </p>
                        <p className="text-xs text-(--ink-3)">
                          {r.crewName ?? 'No crew'}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="w-56 px-3 py-3">
                    <div className="flex items-center gap-3">
                      <Progress
                        value={(r.jobs / maxJobs) * 100}
                        className="flex-1"
                      />
                      <span className="w-8 text-right font-semibold">
                        {r.jobs}
                      </span>
                    </div>
                  </td>
                  <td className="w-56 px-3 py-3">
                    <div className="flex items-center gap-3">
                      <Progress
                        value={(r.hours / maxHours) * 100}
                        className="flex-1"
                        color="var(--sky)"
                      />
                      <span className="w-10 text-right font-semibold">
                        {r.hours}h
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <Stars value={r.rating} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Stars({ value }: { value: number | null }) {
  return (
    <span
      className="flex items-center gap-1"
      aria-label={value === null ? 'Not rated' : `${value.toFixed(1)} out of 5`}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <Star
          key={i}
          className={cn(
            'size-3.5',
            value !== null && i < Math.round(value)
              ? 'fill-(--sun) text-(--sun)'
              : 'text-(--line-2)',
          )}
        />
      ))}
      <span className="ml-1 text-[13px] font-semibold">
        {value === null ? '—' : value.toFixed(1)}
      </span>
    </span>
  )
}

// ---------------------------------------------------------------------------
// Profile + invite
// ---------------------------------------------------------------------------

function MemberProfile({
  member,
  performance,
  days,
  timeOff,
  canEditRole,
  canEditCerts,
  canSeeTimeOffTab,
  actions,
  onClose,
  onAddTimeOff,
}: {
  member: TeamMember
  performance: MemberPerformance | undefined
  days: number
  timeOff: Array<TimeOff>
  canEditRole: boolean
  canEditCerts: boolean
  canSeeTimeOffTab: boolean
  actions: ReturnType<typeof useMemberMutations>
  onClose: () => void
  onAddTimeOff: () => void
}) {
  const [cert, setCert] = useState('')
  const today = todayISO()
  const certifications = performance?.certifications ?? []
  const upcoming = timeOff
    .filter((x) => x.member_id === member.id && x.end_date >= today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
  const saveCerts = (next: Array<string>) =>
    void actions.update(member.id, { certifications: next })

  return (
    <Drawer
      open
      onClose={onClose}
      width={600}
      title={
        <span className="flex items-center gap-3">
          <Avatar
            name={member.display_name}
            color={member.color ?? undefined}
            size={44}
          />
          {member.display_name}
        </span>
      }
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={member.role === 'owner' ? 'dark' : 'lime'}>
            {ROLE_LABEL[member.role]}
          </Badge>
          <StatusBadge status={member.status} />
          {performance?.crewName && `· ${performance.crewName}`}
        </span>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          {[
            {
              label: 'Jobs completed',
              value: performance?.jobs ?? '—',
              sub: `last ${days} days`,
            },
            {
              label: 'Hours worked',
              value: performance ? `${performance.hours}h` : '—',
              sub: `last ${days} days`,
            },
            {
              label: 'Customer rating',
              value:
                performance?.rating != null
                  ? performance.rating.toFixed(1)
                  : '—',
              sub: 'out of 5',
            },
          ].map((k) => (
            <Card key={k.label} className="p-4">
              <p className="text-xs font-semibold text-(--ink-3)">{k.label}</p>
              <p className="crm-display mt-1 text-2xl font-semibold">
                {k.value}
              </p>
              <p className="text-[11px] text-(--ink-3)">{k.sub}</p>
            </Card>
          ))}
        </div>

        <Card className="p-5">
          <p className="mb-3 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
            Contact information
          </p>
          <p className="flex items-center gap-2 text-sm">
            <Mail className="size-4 text-(--ink-3)" /> {member.email ?? '—'}
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm">
            <Phone className="size-4 text-(--ink-3)" /> {member.phone || '—'}
          </p>
          {canEditRole && (
            <Field
              label="Role"
              className="mt-4"
              hint={ROLE_DESCRIPTION[member.role]}
            >
              <SelectInput
                value={member.role}
                disabled={actions.busy}
                onChange={(e) => {
                  const role = e.target.value as Exclude<OrgRole, 'owner'>
                  void actions
                    .update(member.id, { role })
                    .then(
                      (ok) =>
                        ok &&
                        toast(
                          `${member.display_name} is now ${ROLE_LABEL[role]}`,
                        ),
                    )
                }}
              >
                {(['admin', 'dispatcher', 'worker'] as const).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </SelectInput>
            </Field>
          )}
        </Card>

        <Card className="p-5">
          <p className="mb-3 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
            Certifications
          </p>
          <div className="flex flex-wrap gap-2">
            {certifications.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1.5 rounded-full bg-(--sage) py-1 pr-1.5 pl-2.5 text-xs font-semibold"
              >
                <BadgeCheck className="size-3.5 text-(--leaf-600)" /> {c}
                {canEditCerts && (
                  <button
                    type="button"
                    aria-label={`Remove ${c}`}
                    disabled={actions.busy}
                    className="cursor-pointer rounded-full p-0.5 hover:bg-white"
                    onClick={() =>
                      saveCerts(certifications.filter((x) => x !== c))
                    }
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))}
            {certifications.length === 0 && (
              <p className="text-sm text-(--ink-3)">None on file.</p>
            )}
          </div>
          {canEditCerts && (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (!cert.trim()) return
                saveCerts([...certifications, cert.trim()])
                setCert('')
              }}
            >
              <TextInput
                value={cert}
                maxLength={80}
                onChange={(e) => setCert(e.target.value)}
                placeholder="e.g. Pesticide Applicator"
                aria-label="Add certification"
              />
              <Btn
                type="submit"
                variant="outline"
                icon={Plus}
                disabled={!cert.trim() || actions.busy}
              >
                Add
              </Btn>
            </form>
          )}
        </Card>

        <Card className="p-5">
          <p className="mb-3 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
            Availability
          </p>
          <p className="text-sm">
            {member.work_days.length === 0
              ? 'No regular work days'
              : `${member.work_days.map((d) => WEEKDAY_SHORT[d - 1]).join(', ')} · ${fmtTime(hhmm(member.work_start))}–${fmtTime(hhmm(member.work_end))}`}
          </p>
          <div className="mt-4 flex items-center justify-between">
            <p className="text-[13px] font-semibold">Time off</p>
            {canSeeTimeOffTab && (
              <Btn variant="ghost" size="sm" icon={Plus} onClick={onAddTimeOff}>
                Manage
              </Btn>
            )}
          </div>
          <ul className="mt-2 space-y-1.5">
            {upcoming.map((x) => (
              <li key={x.id} className="flex items-center gap-2 text-[13px]">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-bold',
                    x.status === 'pending'
                      ? DAY_STATE_STYLE.pending
                      : DAY_STATE_STYLE[x.kind],
                  )}
                >
                  {KIND_LABEL[x.kind]}
                  {x.status === 'pending' && ' (pending)'}
                </span>
                {fmtDate(x.start_date)}
                {x.end_date !== x.start_date && ` – ${fmtDate(x.end_date)}`}
              </li>
            ))}
            {upcoming.length === 0 && (
              <li className="text-[13px] text-(--ink-3)">
                No upcoming time off.
              </li>
            )}
          </ul>
          {performance && (
            <p className="mt-4 flex items-center gap-1.5 text-xs text-(--ink-3)">
              <Clock className="size-3" /> Joined{' '}
              {fmtDate(performance.joinedAt.slice(0, 10), {
                month: 'short',
                year: 'numeric',
              })}
            </p>
          )}
        </Card>
      </div>
    </Drawer>
  )
}

function InviteModal({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('worker')
  const [result, setResult] = useState<{
    inviteLink: string
    resent: boolean
    delivery: 'sent' | 'failed'
  } | null>(null)
  const invite = useInviteTeamMember()
  const valid = /\S+@\S+\.\S+/.test(email)

  const copyLink = async (link: string) => {
    await navigator.clipboard.writeText(link)
  }

  const submit = async () => {
    try {
      const created = await invite.mutateAsync({ email, role })
      toast(
        created.delivery === 'sent'
          ? 'Invitation email accepted for sending'
          : 'Unable to confirm sending. Copy the link or retry.',
        created.delivery === 'sent' ? undefined : 'warning',
      )
      setResult(created)
    } catch (e) {
      toast(
        e instanceof Error ? e.message : 'Could not create the invite.',
        'warning',
      )
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title="Invite a team member"
      subtitle="Email a secure invitation, valid for seven days."
      footer={
        result ? (
          <>
            <Btn variant="ghost" disabled={invite.isPending} onClick={onClose}>
              Done
            </Btn>
          </>
        ) : (
          <>
            <Btn variant="ghost" onClick={onClose}>
              Cancel
            </Btn>
            <Btn
              icon={Mail}
              disabled={!valid || invite.isPending}
              onClick={submit}
            >
              {invite.isPending ? 'Sending…' : 'Send invitation'}
            </Btn>
          </>
        )
      }
    >
      {result ? (
        <InvitationDelivery
          email={email}
          inviteLink={result.inviteLink}
          delivery={result.delivery}
          busy={invite.isPending}
          onRetry={submit}
          onCopy={() => {
            copyLink(result.inviteLink).then(
              () => toast('Link copied'),
              () => toast('Couldn’t copy; select the link instead.', 'warning'),
            )
          }}
        />
      ) : (
        <div className="grid gap-4">
          <p className="text-sm text-(--ink-3)">
            Sending again to an email with a pending invitation replaces its
            earlier link. Only the latest generated link works.
          </p>
          <Field label="Email">
            <TextInput
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              autoFocus
            />
          </Field>
          <Field label="Role">
            <div className="grid gap-2">
              {(['admin', 'dispatcher', 'worker'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-2xl border p-3 text-left',
                    role === r
                      ? 'border-(--leaf-600) bg-(--lime-100)'
                      : 'border-(--line-2) hover:border-(--leaf-500)',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 size-4 shrink-0 rounded-full border-2',
                      role === r
                        ? 'border-(--leaf-700) bg-(--leaf-700) ring-2 ring-white ring-inset'
                        : 'border-(--line-2)',
                    )}
                  />
                  <span>
                    <span className="block text-sm font-bold">
                      {ROLE_LABEL[r]}
                    </span>
                    <span className="block text-xs text-(--ink-3)">
                      {ROLE_DESCRIPTION[r]}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </Field>
        </div>
      )}
    </Modal>
  )
}
