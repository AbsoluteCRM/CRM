import { useMemo, useState } from 'react'
import { skipToken, useQuery } from '@tanstack/react-query'
import { useRole } from '#/integrations/organization/use-role'
import { useTRPC } from '#/integrations/trpc/react'
import { useOrganization } from '#/integrations/organization/context'
import { useMyMember, useTeamMembers } from '#/integrations/teams/teams'
import { useClients } from '#/integrations/clients/clients'
import { useRequests } from '#/integrations/requests/requests'
import { rowEnd, serviceNames, useJobBoard } from '#/integrations/jobs/jobs'
import type { JobBoard, JobRow } from '#/integrations/jobs/jobs'
import { WeatherBadge, WeatherCard } from '#/components/crm/DashboardWeather'
import type { WeatherState } from '#/components/crm/DashboardWeather'
import { Link, createFileRoute } from '@tanstack/react-router'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  HardHat,
  Handshake,
  MessageSquareDiff,
  Receipt,
  UserPlus,
  Users,
} from 'lucide-react'

import PageShell from '#/components/crm/PageShell'
import {
  BarChart,
  CATEGORICAL,
  DonutChart,
  LineChart,
  OTHER_COLOR,
} from '#/components/crm/charts'
import {
  btnClass,
  Card,
  CardHeader,
  ColorDot,
  EmptyState,
  Progress,
  StatusBadge,
} from '#/components/crm/ui'
import { useTenant } from '#/mocks/crm-store'
import { SampleDataNote } from '#/mocks/SampleDataBadge'
import {
  addDays,
  compactMoney,
  fmtDate,
  fmtLongDate,
  fmtTime,
  money,
  relativeTime,
  startOfMonth,
  startOfWeek,
  todayISO,
} from '#/components/crm/format'
import type { ActivityKind, Job } from '#/mocks/crm-types'
import type { LucideIcon } from 'lucide-react'
import { themeVars } from '#/components/crm/colors'
import { useAppTheme } from '#/components/layout/AppTheme'

export const Route = createFileRoute('/_authed/dashboard')({
  component: DashboardPage,
})

const ACTIVITY_ICON: Record<ActivityKind, LucideIcon> = {
  client_created: UserPlus,
  job_completed: CheckCircle2,
  job_scheduled: CalendarPlus,
  request_submitted: MessageSquareDiff,
  request_approved: CheckCircle2,
  request_rejected: MessageSquareDiff,
  crew_assigned: Users,
  invoice_paid: Receipt,
  invoice_sent: Receipt,
  member_invited: UserPlus,
  settings: ClipboardList,
}

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

function earned(jobs: Array<JobRow>, from: string, to: string) {
  return jobs
    .filter((j) => j.status === 'completed' && j.date >= from && j.date <= to)
    .reduce((s, j) => s + (j.priceCents ?? 0), 0)
}

/** What the weather card counts: visits by date and (mock-shaped) status. */
function weatherJobs(rows: Array<JobRow>): Array<Pick<Job, 'date' | 'status'>> {
  return rows.map((r) => ({
    date: r.date,
    status:
      r.status === 'skipped' || r.status === 'no_show' ? 'cancelled' : r.status,
  }))
}

const minDate = (...dates: Array<string>) => [...dates].sort()[0]

function Delta({ now, before }: { now: number; before: number }) {
  if (!before)
    return <span className="text-xs text-(--cream)/50">no prior data</span>
  const pct = Math.round(((now - before) / before) * 100)
  const up = pct >= 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-(--lime)' : 'text-[#f4b29a]'}`}
    >
      <Icon className="size-3.5" />
      {Math.abs(pct)}% vs last period
    </span>
  )
}

function DashboardPage() {
  const access = useRole()
  const { me } = useMyMember()
  // The signed-in member's own name; the greeting stays generic while loading.
  const firstName = me?.display_name.trim().split(/\s+/)[0] || 'there'
  const today = todayISO()
  const { organization } = useOrganization()
  const trpc = useTRPC()
  const query = useQuery(
    trpc.weather.forecast.queryOptions(
      organization ? { organizationId: organization.id } : skipToken,
      { staleTime: 600_000, refetchInterval: 600_000, retry: false },
    ),
  )
  // Until the role is known, show the crew view: it has no revenue or team data.
  const crewView = !access.can('manageJobs')
  // Owners: 12 weeks of history (and last month) for the charts; crews: this
  // week and the next two.
  const board = useJobBoard(
    crewView
      ? { from: startOfWeek(today), to: addDays(today, 14) }
      : {
          from: minDate(
            addDays(startOfWeek(today), -77),
            startOfMonth(addDays(startOfMonth(today), -1)),
            addDays(today, -30),
          ),
          to: addDays(today, 14),
        },
  )
  const boardData = board.data
  const myCrew = boardData?.crews.find((c) => c.id === boardData.myCrewId)
  const weather: WeatherState = {
    data: query.data,
    isError: query.isError,
    retry: () => {
      void query.refetch()
    },
  }

  return (
    <PageShell
      kicker={fmtLongDate(today)}
      title={`${greeting()}, ${firstName}`}
      subtitle={
        crewView
          ? `Here’s what ${myCrew?.name ?? 'your crew'} has on today.`
          : `Here’s how ${organization?.name ?? 'your company'} is doing today.`
      }
      actions={
        <>
          <WeatherBadge weather={weather} />
          {access.can('manageRequests') && (
            <Link
              to="/requests"
              search={{ new: true }}
              className={btnClass('outline')}
            >
              <MessageSquareDiff className="size-4" /> New request
            </Link>
          )}
          {access.can('manageJobs') && (
            <Link to="/calendar" search={{ new: true }} className={btnClass()}>
              <CalendarPlus className="size-4" /> Schedule job
            </Link>
          )}
        </>
      }
    >
      {board.error && (
        <p className="mb-3 text-xs text-(--clay)">
          Couldn’t load jobs: {board.error.message}
        </p>
      )}
      {crewView ? (
        <WorkerDay board={board.data} weather={weather} />
      ) : (
        <OwnerDashboard board={board.data} weather={weather} />
      )}
    </PageShell>
  )
}

// ---------------------------------------------------------------------------
// Owner / manager dashboard
// ---------------------------------------------------------------------------

function OwnerDashboard({
  board,
  weather,
}: {
  board: JobBoard | undefined
  weather: WeatherState
}) {
  const theme = useAppTheme()
  const themeColors = themeVars(theme)
  const today = todayISO()
  const [range, setRange] = useState<'30d' | '12w'>('30d')
  const access = useRole()
  const showRevenue = access.can('viewRevenue')
  const { organization } = useOrganization()
  const requestsQ = useRequests(
    organization?.id,
    access.can('manageRequests'),
  ).requests
  const clientsQ = useClients()
  const membersQ = useTeamMembers()
  const rows = useMemo(() => board?.rows ?? [], [board])

  const stats = useMemo(() => {
    const jobs = rows
    const requests = requestsQ.data ?? []
    const clients = clientsQ.data ?? []
    const members = membersQ.data ?? []
    const crews = board?.crews ?? []
    const weekStart = startOfWeek(today)
    const monthStart = startOfMonth(today)
    const daysIntoWeek = Math.round(
      (Date.parse(today) - Date.parse(weekStart)) / 86_400_000,
    )
    const daysIntoMonth = Number(today.slice(8, 10)) - 1
    const prevMonthStart = startOfMonth(addDays(monthStart, -1))

    const todays = jobs.filter(
      (j) =>
        j.date === today && j.status !== 'cancelled' && j.status !== 'skipped',
    )
    const last30 = addDays(today, -30)
    const recentRequests = requests.filter(
      (r) => r.submitted_at.slice(0, 10) >= last30,
    )

    const crewsWithMembers = crews.filter((c) => c.memberIds.length > 0)
    const activeCrews = crewsWithMembers.filter((c) =>
      todays.some((j) => j.crewId === c.id),
    )
    const availableCrews = crewsWithMembers.filter(
      (c) =>
        !todays.some(
          (j) =>
            j.crewId === c.id &&
            (j.status === 'assigned' || j.status === 'in_progress'),
        ),
    )

    return {
      revenue: {
        today: earned(jobs, today, today),
        yesterday: earned(jobs, addDays(today, -1), addDays(today, -1)),
        week: earned(jobs, weekStart, today),
        prevWeek: earned(
          jobs,
          addDays(weekStart, -7),
          addDays(weekStart, -7 + daysIntoWeek),
        ),
        month: earned(jobs, monthStart, today),
        prevMonth: earned(
          jobs,
          prevMonthStart,
          addDays(prevMonthStart, daysIntoMonth),
        ),
      },
      jobs: {
        today: todays.length,
        completed: todays.filter((j) => j.status === 'completed').length,
        pending: todays.filter(
          (j) =>
            j.status === 'scheduled' ||
            j.status === 'assigned' ||
            j.status === 'in_progress',
        ).length,
        unassigned: jobs.filter(
          (j) => j.date >= today && j.status === 'scheduled',
        ).length,
      },
      requests: {
        new: requests.filter((r) => r.status === 'submitted').length,
        approved: recentRequests.filter((r) =>
          ['approved', 'scheduled', 'converted'].includes(r.status),
        ).length,
        rejected: recentRequests.filter((r) => r.status === 'rejected').length,
        open: requests.filter((r) =>
          ['submitted', 'reviewing', 'estimated'].includes(r.status),
        ).length,
      },
      clients: {
        total: clients.filter((c) => c.status !== 'lead').length,
        newThisMonth: clients.filter(
          (c) => c.created_at.slice(0, 10) >= monthStart,
        ).length,
        leads: clients.filter((c) => c.status === 'lead').length,
      },
      teams: {
        active: activeCrews.length,
        available: availableCrews.length,
        total: crewsWithMembers.length,
        people: members.filter(
          (m) => m.status === 'active' && m.role === 'worker',
        ).length,
      },
    }
  }, [rows, board, requestsQ.data, clientsQ.data, membersQ.data, today])

  const trend = useMemo(() => {
    if (range === '30d') {
      return Array.from({ length: 30 }, (_, i) => {
        const d = addDays(today, i - 29)
        return {
          label: fmtDate(d, { month: 'short', day: 'numeric' }),
          value: earned(rows, d, d),
          detail: fmtDate(d, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          }),
        }
      })
    }
    const ws = startOfWeek(today)
    return Array.from({ length: 12 }, (_, i) => {
      const s = addDays(ws, (i - 11) * 7)
      return {
        label: fmtDate(s),
        value: earned(rows, s, addDays(s, 6)),
        detail: `Week of ${fmtDate(s)}`,
      }
    })
  }, [rows, range, today])

  const completedWeekly = useMemo(() => {
    const ws = startOfWeek(today)
    return Array.from({ length: 8 }, (_, i) => {
      const s = addDays(ws, (i - 7) * 7)
      const e = addDays(s, 6)
      return {
        label: i === 7 ? 'This wk' : fmtDate(s),
        value: rows.filter(
          (j) => j.status === 'completed' && j.date >= s && j.date <= e,
        ).length,
        detail: `Week of ${fmtDate(s)}`,
      }
    })
  }, [rows, today])

  const breakdown = useMemo(() => {
    const since = addDays(today, -30)
    const totals = new Map<string, number>()
    rows
      .filter((j) => j.status === 'completed' && j.date >= since)
      .forEach((j) => {
        const names = j.services.length
          ? j.services.map((x) => x.name)
          : [j.title]
        // Roles without revenue access see the share of jobs, not dollars.
        const share = (showRevenue ? (j.priceCents ?? 0) : 1) / names.length
        names.forEach((name) =>
          totals.set(name, (totals.get(name) ?? 0) + share),
        )
      })
    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
    const top = sorted.slice(0, 4).map(([name, value], i) => ({
      label: name,
      value: Math.round(value),
      color: CATEGORICAL[i],
    }))
    const rest = sorted.slice(4).reduce((s, [, v]) => s + v, 0)
    if (rest > 0)
      top.push({
        label: 'Other services',
        value: Math.round(rest),
        color: OTHER_COLOR,
      })
    return top
  }, [rows, today, showRevenue])

  const r = stats.revenue

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Revenue hero: owners and managers only. Dispatchers never see it. */}
      {showRevenue && (
        <>
          <section className="crm-rise relative overflow-hidden rounded-[26px] bg-(--leaf-900) p-6 text-(--cream) lg:col-span-8">
            <div
              className="crm-leaf-pattern pointer-events-none absolute inset-0 opacity-50"
              aria-hidden
            />
            <div className="relative">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold tracking-[0.16em] text-(--lime) uppercase">
                    Revenue
                  </p>
                  <p className="mt-1 text-sm text-(--cream)/60">
                    Earned from completed jobs
                  </p>
                </div>
                <div className="rounded-full bg-white/10 p-1">
                  {(['30d', '12w'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setRange(k)}
                      className={`h-7 cursor-pointer rounded-full px-3 text-xs font-semibold ${range === k ? 'bg-(--lime) text-(--leaf-950)' : 'text-(--cream)/70 hover:text-(--cream)'}`}
                    >
                      {k === '30d' ? '30 days' : '12 weeks'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
                {[
                  { label: 'Today', now: r.today, before: r.yesterday },
                  { label: 'This week', now: r.week, before: r.prevWeek },
                  { label: 'This month', now: r.month, before: r.prevMonth },
                ].map((k, i) => (
                  <div
                    key={k.label}
                    className={
                      i
                        ? 'border-t border-white/10 pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4'
                        : ''
                    }
                  >
                    <p className="text-xs font-semibold text-(--cream)/60">
                      {k.label}
                    </p>
                    <p
                      className={`crm-display mt-1 font-semibold ${i === 2 ? 'text-3xl text-(--lime) sm:text-[40px]' : 'text-2xl sm:text-3xl'}`}
                    >
                      {money(k.now)}
                    </p>
                    <Delta now={k.now} before={k.before} />
                  </div>
                ))}
              </div>
              <div className="mt-5">
                {trend.some((d) => d.value > 0) ? (
                  <LineChart
                    data={trend}
                    height={210}
                    color={theme.accent}
                    dark
                    format={compactMoney}
                    ariaLabel={`Revenue trend, ${range === '30d' ? 'last 30 days' : 'last 12 weeks'}`}
                  />
                ) : (
                  <div className="flex h-[210px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 text-center">
                    <p className="text-sm font-semibold">No revenue yet</p>
                    <p className="mt-1 max-w-xs text-xs text-(--cream)/60">
                      Your trend appears here as soon as the first jobs are
                      marked complete.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>
          <WeatherCard weather={weather} jobs={weatherJobs(rows)} />
        </>
      )}

      {/* KPI groups */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:col-span-12 xl:grid-cols-4">
        <KpiGroup
          icon={HardHat}
          title="Jobs"
          to="/jobs"
          stats={[
            { label: 'Scheduled today', value: stats.jobs.today },
            { label: 'Completed today', value: stats.jobs.completed },
            { label: 'Pending', value: stats.jobs.pending },
          ]}
          footer={
            <div>
              <div className="mb-1.5 flex justify-between text-xs text-(--ink-3)">
                <span>Today’s progress</span>
                <span className="font-semibold text-(--ink)">
                  {stats.jobs.completed}/{stats.jobs.today}
                </span>
              </div>
              <Progress
                value={
                  stats.jobs.today
                    ? (stats.jobs.completed / stats.jobs.today) * 100
                    : 0
                }
              />
            </div>
          }
        />
        <KpiGroup
          icon={MessageSquareDiff}
          title="Requests"
          to="/requests"
          stats={[
            {
              label: 'New',
              value: stats.requests.new,
              highlight: stats.requests.new > 0,
            },
            { label: 'Approved', value: stats.requests.approved },
            { label: 'Rejected', value: stats.requests.rejected },
          ]}
          footer={
            <p className="text-xs text-(--ink-3)">
              {stats.requests.open} open in the pipeline · last 30 days
            </p>
          }
        />
        <KpiGroup
          icon={Handshake}
          title="Clients"
          to="/clients"
          stats={[
            { label: 'Total clients', value: stats.clients.total },
            { label: 'New this month', value: stats.clients.newThisMonth },
          ]}
          footer={
            <p className="text-xs text-(--ink-3)">
              {stats.clients.leads} leads waiting to convert
            </p>
          }
        />
        <KpiGroup
          icon={Users}
          title="Teams"
          to="/teams"
          stats={[
            { label: 'Active crews', value: stats.teams.active },
            { label: 'Available crews', value: stats.teams.available },
          ]}
          footer={
            <p className="text-xs text-(--ink-3)">
              {stats.teams.people} field staff across {stats.teams.total} crews
            </p>
          }
        />
      </div>

      {!showRevenue && (
        <WeatherCard weather={weather} jobs={weatherJobs(rows)} />
      )}

      {/* Charts */}
      <Card className={showRevenue ? 'lg:col-span-6' : 'lg:col-span-4'}>
        <CardHeader title="Jobs completed" subtitle="Per week, last 8 weeks" />
        <div className="px-4 pt-3 pb-4">
          {completedWeekly.some((d) => d.value > 0) ? (
            <BarChart
              data={completedWeekly}
              highlightIndex={7}
              color={themeColors['--leaf-300'] ?? '#9cc8a8'}
              highlightColor={themeColors['--leaf-600'] ?? '#1f8a4c'}
              ariaLabel="Jobs completed per week"
            />
          ) : (
            <EmptyState
              title="No completed jobs yet"
              body="Weekly completions show up here once crews start finishing work."
            />
          )}
        </div>
      </Card>
      <Card className={showRevenue ? 'lg:col-span-6' : 'lg:col-span-4'}>
        <CardHeader
          title="Services breakdown"
          subtitle={
            showRevenue
              ? 'Share of revenue, last 30 days'
              : 'Share of completed jobs, last 30 days'
          }
        />
        <div className="px-5 pt-4 pb-5">
          {breakdown.length ? (
            <DonutChart
              data={breakdown}
              format={(v) =>
                showRevenue ? compactMoney(v) : `${Math.round(v)} jobs`
              }
              centerLabel="30-day total"
              centerValue={
                showRevenue
                  ? compactMoney(breakdown.reduce((sum, d) => sum + d.value, 0))
                  : String(
                      Math.round(
                        breakdown.reduce((sum, d) => sum + d.value, 0),
                      ),
                    )
              }
            />
          ) : (
            <EmptyState
              title="No completed jobs yet"
              body="Completed work will show up here by service."
            />
          )}
        </div>
      </Card>

      {/* Today + activity */}
      <TodayByCrew board={board} />
      <ActivityFeed />
    </div>
  )
}

function KpiGroup({
  icon: Icon,
  title,
  to,
  stats,
  footer,
}: {
  icon: LucideIcon
  title: string
  to: '/jobs' | '/requests' | '/clients' | '/teams'
  stats: Array<{ label: string; value: number; highlight?: boolean }>
  footer?: React.ReactNode
}) {
  return (
    <Card className="crm-rise flex flex-col p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-(--lime-100) text-(--leaf-700)">
            <Icon className="size-[18px]" />
          </span>
          <h3 className="text-[15px] font-bold">{title}</h3>
        </div>
        <Link
          to={to}
          aria-label={`Open ${title}`}
          className="flex size-8 items-center justify-center rounded-full text-(--ink-3) no-underline hover:bg-(--sage) hover:text-(--ink)"
        >
          <ArrowRight className="size-4" />
        </Link>
      </div>
      <div
        className={`mt-4 grid gap-3 ${stats.length === 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}
      >
        {stats.map((s) => (
          <div key={s.label}>
            <p
              className={`crm-display text-[28px] leading-none font-semibold ${s.highlight ? 'text-(--leaf-600)' : 'text-(--ink)'}`}
            >
              {s.value}
            </p>
            <p className="mt-1.5 text-xs leading-tight text-(--ink-3)">
              {s.label}
            </p>
          </div>
        ))}
      </div>
      {footer && <div className="mt-auto pt-4">{footer}</div>}
    </Card>
  )
}

function TodayByCrew({ board }: { board: JobBoard | undefined }) {
  const today = todayISO()
  const rows = board?.rows ?? []
  const crews = (board?.crews ?? []).filter((c) => c.memberIds.length > 0)
  const unassigned = rows.filter(
    (j) => j.date === today && j.status === 'scheduled',
  )
  return (
    <Card className="lg:col-span-8">
      <CardHeader
        title="Today’s crews"
        subtitle="Live progress by crew"
        action={
          <Link to="/calendar" className={btnClass('ghost', 'sm')}>
            Dispatch board <ArrowRight className="size-3.5" />
          </Link>
        }
      />
      <div className="grid gap-3 p-5 sm:grid-cols-2">
        {crews.length === 0 && (
          <EmptyState
            className="sm:col-span-2"
            icon={Users}
            title="No crews yet"
            body="Build your first crew on the Team page."
          />
        )}
        {crews.map((crew) => {
          const color = crew.color ?? '#2f7350'
          const jobs = rows
            .filter(
              (j) =>
                j.date === today &&
                j.crewId === crew.id &&
                j.status !== 'cancelled' &&
                j.status !== 'skipped',
            )
            .sort((a, b) => a.start.localeCompare(b.start))
          const done = jobs.filter(
            (j) => j.status === 'completed' || j.status === 'no_show',
          ).length
          const current =
            jobs.find((j) => j.status === 'in_progress') ??
            jobs.find((j) => j.status === 'assigned')
          return (
            <div
              key={crew.id}
              className="rounded-2xl border border-(--line) bg-(--cream)/50 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <ColorDot color={color} />
                  <p className="truncate text-sm font-bold">{crew.name}</p>
                </div>
                <span className="text-xs font-semibold text-(--ink-3)">
                  {done}/{jobs.length} done
                </span>
              </div>
              <Progress
                className="mt-3"
                value={jobs.length ? (done / jobs.length) * 100 : 0}
                color={color}
              />
              {current ? (
                <Link
                  to="/jobs"
                  search={{ id: current.id }}
                  className="mt-3 flex items-center justify-between gap-2 text-[13px] text-(--ink) no-underline"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {current.clientName}
                    </p>
                    <p className="truncate text-xs text-(--ink-3)">
                      {fmtTime(current.start)}–{fmtTime(rowEnd(current))} ·{' '}
                      {serviceNames(current)}
                    </p>
                  </div>
                  <StatusBadge status={current.status} />
                </Link>
              ) : (
                <p className="mt-3 text-[13px] text-(--ink-3)">
                  {jobs.length
                    ? 'All jobs complete for today.'
                    : 'No jobs today. Available for dispatch.'}
                </p>
              )}
            </div>
          )
        })}
        {unassigned.length > 0 && (
          <Link
            to="/jobs"
            className="flex items-center justify-between rounded-2xl border border-dashed border-(--sun) bg-(--sun-100) p-4 text-[13px] font-semibold text-(--ink) no-underline sm:col-span-2"
          >
            {unassigned.length} job{unassigned.length === 1 ? '' : 's'} today
            still need a crew
            <ArrowRight className="size-4" />
          </Link>
        )}
      </div>
    </Card>
  )
}

/** Still demo data: there is no activity log in the database yet. */
function ActivityFeed() {
  const t = useTenant()
  return (
    <Card className="lg:col-span-4">
      <CardHeader title="Recent activity" subtitle="Across your workspace" />
      <div className="px-5 pt-3">
        <SampleDataNote>Activity is still demo data.</SampleDataNote>
      </div>
      <ol className="relative space-y-1 px-3 pb-3">
        {t.activity.slice(0, 9).map((a) => {
          const Icon = ACTIVITY_ICON[a.kind]
          return (
            <li
              key={a.id}
              className="flex gap-3 rounded-xl px-2 py-2 hover:bg-(--cream)"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-(--sage) text-(--leaf-700)">
                <Icon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] leading-snug text-(--ink)">
                  {a.text}
                </p>
                <p className="mt-0.5 text-[11px] text-(--ink-3)">
                  {a.actor} · {relativeTime(a.at)}
                </p>
              </div>
            </li>
          )
        })}
        {t.activity.length === 0 && (
          <EmptyState
            title="Nothing yet"
            body="Activity from your team shows up here."
          />
        )}
      </ol>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Contractor view
// ---------------------------------------------------------------------------

function WorkerDay({
  board,
  weather,
}: {
  board: JobBoard | undefined
  weather: WeatherState
}) {
  const theme = useAppTheme()
  const today = todayISO()
  // Workers' boards hold only their crew's published routes.
  const mine = board?.rows ?? []
  const myCrew = board?.crews.find((c) => c.id === board.myCrewId)
  const live = (j: JobRow) => j.status !== 'cancelled' && j.status !== 'skipped'
  const todayJobs = mine
    .filter((j) => j.date === today && live(j))
    .sort(
      (a, b) =>
        (a.sequence ?? Infinity) - (b.sequence ?? Infinity) ||
        a.start.localeCompare(b.start),
    )
  const upcoming = mine
    .filter((j) => j.date > today && live(j))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
    .slice(0, 6)
  const done = todayJobs.filter((j) => j.status === 'completed').length
  const weekDone = mine.filter(
    (j) => j.status === 'completed' && j.date >= startOfWeek(today),
  ).length

  return (
    <div className="grid items-start gap-5 lg:grid-cols-12">
      {/* On wide screens the card takes the height of the weather and weekly
          cards beside it, and the job list scrolls inside. */}
      <section className="relative overflow-hidden rounded-[26px] bg-(--leaf-900) p-6 text-(--cream) lg:col-span-8 lg:min-h-[22rem] lg:self-stretch lg:p-0">
        <div
          className="crm-leaf-pattern pointer-events-none absolute inset-0 opacity-50"
          aria-hidden
        />
        <div className="relative flex flex-col lg:absolute lg:inset-0 lg:p-6">
          <p className="text-[11px] font-bold tracking-[0.16em] text-(--lime) uppercase">
            My day · {myCrew?.name ?? 'No crew yet'}
          </p>
          <p className="crm-display mt-2 text-4xl font-semibold">
            {done} of {todayJobs.length} jobs done
          </p>
          <Progress
            className="mt-4 bg-white/10"
            value={todayJobs.length ? (done / todayJobs.length) * 100 : 0}
            color={theme.accent}
          />
          <ol
            aria-label="Today’s jobs"
            className="mt-5 space-y-2 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin] lg:-mr-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-3"
          >
            {todayJobs.map((j, i) => (
              <li key={j.id}>
                <Link
                  to="/jobs"
                  search={{ id: j.id }}
                  className="flex items-center gap-3 rounded-2xl bg-white/6 px-4 py-3 text-(--cream) no-underline hover:bg-white/10"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--lime) text-xs font-bold text-(--leaf-950)">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">
                      {j.clientName}
                    </span>
                    <span className="block truncate text-xs text-(--cream)/60">
                      {fmtTime(j.eta ?? j.start)} · {j.address} ·{' '}
                      {serviceNames(j)}
                    </span>
                  </span>
                  <StatusBadge status={j.status} />
                </Link>
              </li>
            ))}
            {todayJobs.length === 0 && (
              <p className="text-sm text-(--cream)/70">
                No jobs on your published routes today.
              </p>
            )}
          </ol>
        </div>
      </section>
      <div className="flex flex-col gap-5 lg:col-span-4">
        <WeatherCard weather={weather} jobs={weatherJobs(mine)} />
        <Card className="p-5">
          <p className="text-xs font-semibold text-(--ink-3)">
            Completed this week
          </p>
          <p className="crm-display mt-1 text-4xl font-semibold">{weekDone}</p>
          {board?.myRating != null && (
            <p className="mt-1 text-xs text-(--ink-3)">
              Rating {board.myRating.toFixed(1)}
            </p>
          )}
        </Card>
      </div>
      <Card className="lg:col-span-12">
        <CardHeader title="Coming up" subtitle="Next assigned jobs" />
        <div className="divide-y divide-(--line) px-5 pb-3">
          {upcoming.map((j) => (
            <Link
              key={j.id}
              to="/jobs"
              search={{ id: j.id }}
              className="flex items-center justify-between gap-3 py-3 text-sm text-(--ink) no-underline"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">{j.clientName}</p>
                <p className="truncate text-xs text-(--ink-3)">
                  {fmtDate(j.date, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}{' '}
                  · {fmtTime(j.start)} · {serviceNames(j)}
                </p>
              </div>
              <StatusBadge status={j.status} />
            </Link>
          ))}
          {upcoming.length === 0 && <EmptyState title="Nothing upcoming" />}
        </div>
      </Card>
    </div>
  )
}
