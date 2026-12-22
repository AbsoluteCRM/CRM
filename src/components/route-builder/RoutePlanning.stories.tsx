import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createTRPCClient, TRPCClientError } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { act, useState } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { BacklogList } from '#/components/crm/JobBacklog'
import type { Crew } from '#/integrations/crews/crews'
import type {
  DeploymentMonth,
  DeploymentPreview,
  SavedJob,
  SavedRouteSummary,
} from '#/integrations/routes/saved-routes'
import { TRPCProvider } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import { RouteDeploymentDialog } from './RouteDeploymentDialog'
import { RouteDeploymentMonth } from './RouteDeploymentMonth'
import { SavedRouteEditor } from './SavedRouteEditor'
import { SavedRoutesList } from './SavedRoutesList'

const id = (suffix: string) =>
  `0198f0a0-0000-7000-8000-${suffix.padStart(12, '0')}`
const ORG = id('1')
const DATE = '2026-12-13'
const SNOW = id('2')
const LAWN = id('3')
const NORTH = id('4')
const SOUTH = id('5')
const ROUTE = id('6')
const FIRST = id('7')
const SECOND = id('8')
const SCOPE = {
  enabled: true,
  organizationId: ORG,
  input: { organizationId: ORG },
}
const crews: Array<Crew> = [NORTH, SOUTH].map((crewId, index) => ({
  id: crewId,
  organization_id: ORG,
  name: index === 0 ? 'North crew' : 'South crew',
  color: index === 0 ? '#2f7350' : '#a35b3d',
  vehicle: null,
  default_start_time: '08:00:00',
  max_work_minutes: null,
  disabled_at: null,
  archived_at: null,
  crew_members: [],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
}))
const definitions: Array<SavedRouteSummary> = [
  {
    id: SNOW,
    name: 'Snow loop',
    revision: 3,
    defaultCrewId: NORTH,
    schedule: null,
    stopCount: 2,
  },
  {
    id: LAWN,
    name: 'Lawn loop',
    revision: 1,
    defaultCrewId: null,
    schedule: {
      cadence: 'monthly',
      monthDay: 13,
      startDate: DATE,
      endDate: null,
    },
    stopCount: 1,
  },
]
const jobs: Array<SavedJob> = [FIRST, SECOND].map((jobId, index) => ({
  id: jobId,
  latitude: index === 0 ? 51 : null,
  longitude: index === 0 ? -114 : null,
  title: index === 0 ? 'Clear driveway' : 'Clear walk',
  number: `J-10${index}`,
  clientName: index === 0 ? 'Avery Hill' : 'Morgan Hill',
  kind: 'as_needed',
  address: `${index + 1} Oak Avenue`,
  city: 'Calgary',
  serviceNames: ['Snow clearing'],
  status: 'active',
}))
const december: DeploymentMonth = {
  entries: [
    {
      savedRouteId: LAWN,
      name: 'Lawn loop',
      revision: 1,
      occurrenceDate: DATE,
      date: DATE,
      status: 'projected',
      routeId: null,
      crewId: null,
      deploymentId: null,
      canReview: true,
    },
  ],
  routes: [],
}

type OpInput = Record<string, unknown>

function preview(input: OpInput, published = false): DeploymentPreview {
  const crewId = typeof input.crewId === 'string' ? input.crewId : null
  return {
    savedRouteId: SNOW,
    name: 'Snow loop',
    revision: 3,
    date: DATE,
    occurrenceDate: null,
    crewId,
    defaultCrewId: NORTH,
    suggestedCrewId: null,
    suggestions: [
      { crewId: NORTH, areas: ['North district'], count: 1 },
      { crewId: SOUTH, areas: ['South district'], count: 1 },
    ],
    areas: ['North district', 'South district'],
    routeId: published && crewId ? ROUTE : null,
    routeStatus: published && crewId ? 'published' : null,
    items: jobs.map((job, index) => ({
      jobId: job.id,
      title: job.title,
      clientName: job.clientName,
      address: job.address,
      city: job.city,
      area: index === 0 ? 'North district' : 'South district',
      areaCrewId: index === 0 ? NORTH : SOUTH,
      action: 'create',
      reason: null,
      visitId: null,
      sourceDate: DATE,
      existingDate: null,
      assignedRouteId: null,
      jobUpdatedAt: '2026-12-01T00:00:00Z',
      visitUpdatedAt: null,
      visitChoices: [],
    })),
  }
}

function StoryServer({
  children,
  onSave,
  onDeploy,
  published,
  monthData = december,
  storyQueryClient,
}: {
  children: ReactNode
  onSave?: (data: OpInput) => void
  onDeploy?: (data: OpInput) => void
  published?: boolean
  monthData?: DeploymentMonth
  storyQueryClient?: QueryClient
}) {
  const [queryClient] = useState(
    () =>
      storyQueryClient ??
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  const [client] = useState(() =>
    createTRPCClient<TRPCRouter>({
      links: [
        () =>
          ({ op }) =>
            observable((observer) => {
              const input = op.input as OpInput
              try {
                let result: unknown
                switch (op.path) {
                  case 'jobs.backlog':
                    result = {
                      items: [
                        {
                          job_id: FIRST,
                          visit_id: null,
                          due_date: null,
                          occurrence_date: null,
                          kind: 'one_off',
                          title: 'Spring cleanup',
                          client_name: 'Avery Hill',
                        },
                      ],
                      nextCursor: null,
                    }
                    break
                  case 'jobs.scheduleBacklog':
                    onSave?.(input)
                    result = { visitId: SECOND }
                    break
                  case 'routes.runOutcomes':
                    result = [
                      {
                        saved_route_id: LAWN,
                        occurrence_date: DATE,
                        deployment_date: DATE,
                        state: 'held',
                        reason: 'route_draft',
                        attempts: 1,
                      },
                    ]
                    break
                  case 'routes.publishedStops':
                    result = [{ id: FIRST, label: 'Oak Avenue' }]
                    break
                  case 'routes.setOccurrenceOverride':
                  case 'routes.editPublishedRun':
                  case 'routes.retryRun':
                    onSave?.(input)
                    result = null
                    break
                  case 'routes.savedList':
                    result = {
                      items: definitions.filter(
                        (item) =>
                          input.type === 'all' ||
                          (input.type === 'recurring'
                            ? item.schedule
                            : !item.schedule),
                      ),
                      nextCursor: null,
                    }
                    break
                  case 'routes.savedDetail':
                    result = { ...definitions[0], jobs }
                    break
                  case 'routes.savedJobOptions':
                    result = { items: jobs, nextCursor: null }
                    break
                  case 'routes.saveDefinition':
                    onSave?.(input)
                    result = { id: SNOW, revision: 4 }
                    break
                  case 'routes.deploymentMonth':
                    result =
                      input.month === '2026-12-01'
                        ? structuredClone(monthData)
                        : { entries: [], routes: [] }
                    break
                  case 'routes.deploymentOutlook':
                    result = {
                      jobs: jobs.map((j) => ({
                        jobId: j.id,
                        title: j.title,
                        kind: j.kind,
                        clientName: j.clientName,
                        lines: [
                          {
                            name: 'Snow clearing',
                            description: 'Remove accumulated snow',
                          },
                        ],
                        startDate: DATE,
                        endDate: null,
                        rrule: null,
                      })),
                      runs: [
                        {
                          occurrenceDate: DATE,
                          date: DATE,
                          state: 'projected',
                          reason: null,
                          items: jobs.map((j) => ({
                            jobId: j.id,
                            action: 'create',
                            sourceDate: null,
                            reason: j.id === FIRST ? 'outside_agreement' : null,
                          })),
                        },
                      ],
                    }
                    break
                  case 'routes.previewDeployment':
                    result = preview(input, published)
                    break
                  case 'routes.deployDefinition':
                    onDeploy?.(input)
                    result = {
                      status: 'deployed',
                      routeId: ROUTE,
                      visitIds: [id('9'), id('10')],
                      items: preview(input, published).items,
                    }
                    break
                  default:
                    throw new Error(`Unexpected request: ${op.path}`)
                }
                observer.next({ result: { type: 'data', data: result } })
                observer.complete()
              } catch (error) {
                observer.error(
                  TRPCClientError.from(
                    error instanceof Error
                      ? error
                      : new Error('Request failed'),
                  ),
                )
              }
            }),
      ],
    }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  )
}

const meta = { title: 'Operations/Route planning' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const SavedRouteFilters: Story = {
  render: () => (
    <StoryServer>
      <SavedRoutesList
        scope={SCOPE}
        crews={crews}
        onEdit={fn()}
        onDeploy={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('heading', { name: 'Snow loop' })
    await canvas.findByRole('heading', { name: 'Lawn loop' })
    await userEvent.click(canvas.getByRole('tab', { name: 'Recurring' }))
    await canvas.findByRole('heading', { name: 'Lawn loop' })
    expect(
      canvas.queryByRole('heading', { name: 'Snow loop' }),
    ).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('tab', { name: 'As needed' }))
    await canvas.findByRole('heading', { name: 'Snow loop' })
    expect(
      canvas.queryByRole('heading', { name: 'Lawn loop' }),
    ).not.toBeInTheDocument()
  },
}

const saved = fn()
export const OrderedStops: Story = {
  render: () => (
    <StoryServer onSave={saved}>
      <SavedRouteEditor
        id={SNOW}
        scope={SCOPE}
        crews={crews}
        today={DATE}
        onClose={fn()}
        onSaved={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByTestId('map-stops')).toHaveTextContent(
      '1. Clear driveway',
    )
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Move Clear walk up' }),
    )
    const stops = canvas
      .getByRole('region', { name: 'Route stops' })
      .querySelector('ol')
    expect(stops?.firstElementChild).toHaveTextContent('Clear walk')
    expect(
      canvas.getByRole('button', { name: 'Select stop 2 Clear driveway' }),
    ).toBeVisible()
    expect(canvas.getByText('No map location')).toBeVisible()
    expect(canvas.getByTestId('map-stops')).toHaveTextContent(
      '2. Clear driveway',
    )
    expect(canvas.getByTestId('map-stops')).not.toHaveTextContent('Clear walk')
    expect(
      canvas.getByRole('region', { name: 'Saved route map' }),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('tab', { name: 'Settings' }))
    await userEvent.click(canvas.getByRole('tab', { name: /Stops/ }))
    expect(
      canvas.getByRole('button', { name: 'Select stop 2 Clear driveway' }),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Save route' }))
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(
        expect.objectContaining({ jobIds: [SECOND, FIRST] }),
      ),
    )
  },
}

const staleDraftSaved = fn()
const staleDraftClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

export const BackgroundRefreshPreservesDraftRevision: Story = {
  render: () => (
    <StoryServer onSave={staleDraftSaved} storyQueryClient={staleDraftClient}>
      <SavedRouteEditor
        id={SNOW}
        scope={SCOPE}
        crews={crews}
        today={DATE}
        onClose={fn()}
        onSaved={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('tab', { name: 'Settings' }))
    const name = await canvas.findByRole('textbox', { name: 'Route name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'My draft name')
    await act(async () => {
      const updated = staleDraftClient.setQueriesData(
        { queryKey: [['routes', 'savedDetail']] },
        { ...definitions[0], revision: 4, jobs: [...jobs].reverse() },
      )
      expect(updated).toHaveLength(1)
    })
    await userEvent.click(canvas.getByRole('button', { name: 'Save route' }))
    await waitFor(() =>
      expect(staleDraftSaved).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'My draft name',
          revision: 3,
          jobIds: [FIRST, SECOND],
        }),
      ),
    )
  },
}

const projected = fn()
function MonthStory() {
  const [month, setMonth] = useState('2026-12-01')
  return (
    <RouteDeploymentMonth
      scope={SCOPE}
      month={month}
      today={DATE}
      onMonthChange={setMonth}
      onDay={fn()}
      onDeploy={projected}
    />
  )
}

export const MonthNavigation: Story = {
  render: () => (
    <StoryServer>
      <MonthStory />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Projected', { selector: 'span' })
    expect(projected).not.toHaveBeenCalled()
    await userEvent.click(canvas.getByRole('button', { name: 'Next month' }))
    await canvas.findByRole('heading', { name: /January 2027/ })
    await userEvent.click(canvas.getByRole('button', { name: 'Today' }))
    await canvas.findByRole('heading', { name: /December 2026/ })
    const agenda = within(
      await canvas.findByRole('region', { name: 'Selected day agenda' }),
    )
    await userEvent.click(await agenda.findByRole('button', { name: 'Deploy' }))
    expect(projected).toHaveBeenCalledWith({
      id: LAWN,
      name: 'Lawn loop',
      date: DATE,
      occurrenceDate: DATE,
    })
  },
}

const reviewCovered = fn()
const coveredMonth: DeploymentMonth = {
  entries: [
    {
      savedRouteId: LAWN,
      name: 'Lawn loop',
      revision: 2,
      occurrenceDate: DATE,
      date: DATE,
      status: 'covered',
      routeId: ROUTE,
      crewId: NORTH,
      deploymentId: id('12'),
      canReview: true,
    },
    {
      savedRouteId: SNOW,
      name: 'Archived snow loop',
      revision: 2,
      occurrenceDate: DATE,
      date: DATE,
      status: 'changed',
      routeId: ROUTE,
      crewId: NORTH,
      deploymentId: id('13'),
      canReview: false,
    },
  ],
  routes: [
    {
      routeId: ROUTE,
      date: DATE,
      crewId: NORTH,
      crewName: 'North crew',
      status: 'published',
    },
  ],
}

export const ReviewAnAlreadyCoveredRun: Story = {
  render: () => (
    <StoryServer monthData={coveredMonth}>
      <RouteDeploymentMonth
        scope={SCOPE}
        month="2026-12-01"
        today={DATE}
        onMonthChange={fn()}
        onDay={fn()}
        onDeploy={reviewCovered}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const agenda = within(
      await within(canvasElement).findByRole('region', {
        name: 'Selected day agenda',
      }),
    )
    await agenda.findByText('Already covered', { exact: true })
    await agenda.findByText('Archived snow loop', { exact: true })
    expect(agenda.getAllByText('Published', { exact: true })).toHaveLength(2)
    expect(
      agenda.getAllByRole('button', { name: 'Review deployment' }),
    ).toHaveLength(1)
    await userEvent.click(
      await agenda.findByRole('button', { name: 'Review deployment' }),
    )
    expect(reviewCovered).toHaveBeenCalledWith({
      id: LAWN,
      name: 'Lawn loop',
      date: DATE,
      occurrenceDate: DATE,
      crewId: NORTH,
    })
  },
}

const draftSubmitted = fn()
const publishedSubmitted = fn()
function DeploymentStory({ published = false }: { published?: boolean }) {
  return (
    <StoryServer
      onDeploy={published ? publishedSubmitted : draftSubmitted}
      published={published}
    >
      <RouteDeploymentDialog
        selection={{ id: SNOW, name: 'Snow loop', date: DATE }}
        scope={SCOPE}
        crews={crews}
        timezone="America/Edmonton"
        onClose={fn()}
        onDay={fn()}
      />
    </StoryServer>
  )
}

export const MixedCrewsAndNewDraft: Story = {
  render: () => <DeploymentStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(/North crew · 1 stop in North district/)
    expect(canvas.getByLabelText('Crew')).toHaveValue('')
    expect(canvas.getByRole('button', { name: 'Deploy route' })).toBeDisabled()
    await userEvent.selectOptions(canvas.getByLabelText('Crew'), SOUTH)
    const deploy = await canvas.findByRole('button', { name: 'Deploy route' })
    await waitFor(() => expect(deploy).toBeEnabled())
    await userEvent.click(deploy)
    await waitFor(() =>
      expect(draftSubmitted).toHaveBeenCalledWith(
        expect.objectContaining({ crewId: SOUTH, allowPublished: false }),
      ),
    )
  },
}

export const PublishedAppendConfirmation: Story = {
  render: () => <DeploymentStory published />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.selectOptions(canvas.getByLabelText('Crew'), NORTH)
    const confirm = await canvas.findByRole('checkbox', {
      name: /Add these stops now/,
    })
    const append = canvas.getByRole('button', {
      name: 'Add to published route',
    })
    expect(append).toBeDisabled()
    await userEvent.click(confirm)
    await userEvent.click(append)
    await waitFor(() =>
      expect(publishedSubmitted).toHaveBeenCalledWith(
        expect.objectContaining({ crewId: NORTH, allowPublished: true }),
      ),
    )
  },
}

const rollingSave = fn()
export const RollingPublication: Story = {
  render: () => (
    <StoryServer onSave={rollingSave}>
      <SavedRouteEditor
        id={SNOW}
        scope={SCOPE}
        crews={crews}
        today={DATE}
        onClose={fn()}
        onSaved={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('tab', { name: 'Settings' }))
    await userEvent.selectOptions(
      await canvas.findByLabelText('Schedule'),
      'weekly',
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Tuesday' }))
    await userEvent.selectOptions(
      canvas.getByLabelText('Publication'),
      'rolling',
    )
    expect(canvas.getByLabelText('Days ahead')).toHaveValue(7)
    await canvas.findByText(/2026-12-20 inclusive/)
    await canvas.findByText('Deployment outlook')
    await canvas.findByText(/Automatic publication up to 7 days ahead/)
    expect(await canvas.findAllByText(/Remove accumulated snow/)).toHaveLength(
      2,
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Next' }))
    expect(canvas.getByLabelText('Outlook month')).toHaveValue('2027-01')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Review schedule' }),
    )
    await canvas.findByText('Publication review')
    const approval = await canvas.findByLabelText(
      /Allow Clear driveway for Avery Hill outside agreement/,
    )
    expect(approval).not.toBeChecked()
    await userEvent.click(approval)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save and auto-publish' }),
    )
    await waitFor(() =>
      expect(rollingSave).toHaveBeenCalledWith(
        expect.objectContaining({
          defaultCrewId: NORTH,
          schedule: expect.objectContaining({
            publishMode: 'rolling',
            leadDays: 7,
            approvals: { [FIRST]: { [DATE]: DATE } },
            weekdays: [2],
          }),
        }),
      ),
    )
  },
}
const dispatch = fn()
const openBoard = fn()
export const ScheduleBacklog: Story = {
  render: () => (
    <StoryServer onSave={dispatch}>
      <BacklogList scope={SCOPE} today={DATE} crews={crews} onDay={openBoard} />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Schedule' }),
    )
    await userEvent.selectOptions(
      canvas.getByLabelText('Crew (optional)'),
      SOUTH,
    )
    await userEvent.click(
      canvas.getByRole('button', { name: 'Schedule visit' }),
    )
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Open daily board' }),
    )
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        crewId: SOUTH,
        jobId: FIRST,
        date: DATE,
        occurrenceDate: null,
        visitId: null,
      }),
    )
    expect(openBoard).toHaveBeenCalledWith(DATE, SECOND)
  },
}
const retried = fn()
export const RetryHeldRun: Story = {
  render: () => (
    <StoryServer onSave={retried}>
      <MonthStory />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(/route draft/)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Retry publication' }),
    )
    const dialog = within(
      await canvas.findByRole('region', { name: 'Retry publication' }),
    )
    await userEvent.click(
      dialog.getByRole('button', { name: 'Retry publication' }),
    )
    await waitFor(() =>
      expect(retried).toHaveBeenCalledWith(
        expect.objectContaining({
          savedRouteId: LAWN,
          revision: 1,
          occurrenceDate: DATE,
        }),
      ),
    )
  },
}

const changedRun = fn()
export const RemovePublishedStops: Story = {
  render: () => (
    <StoryServer
      onSave={changedRun}
      monthData={{
        entries: [
          {
            ...december.entries[0],
            status: 'published',
            routeId: ROUTE,
            deploymentId: id('12'),
            crewId: NORTH,
          },
        ],
        routes: coveredMonth.routes,
      }}
    >
      <RouteDeploymentMonth
        scope={SCOPE}
        month="2026-12-01"
        today="2026-12-12"
        onMonthChange={fn()}
        onDay={fn()}
        onDeploy={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: /December 13/ }),
    )
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Remove stops' }),
    )
    const confirm = canvas.getByRole('button', {
      name: 'Remove selected stops',
    })
    expect(confirm).toBeDisabled()
    await userEvent.click(
      await canvas.findByRole('checkbox', { name: 'Oak Avenue' }),
    )
    await userEvent.click(confirm)
    await waitFor(() =>
      expect(changedRun).toHaveBeenCalledWith(
        expect.objectContaining({
          savedRouteId: LAWN,
          occurrenceDate: DATE,
          action: 'remove',
          remove: [FIRST],
        }),
      ),
    )
  },
}

const skippedCoveredRun = fn()
export const EditCoveredPublishedRun: Story = {
  render: () => (
    <StoryServer monthData={coveredMonth} onSave={skippedCoveredRun}>
      <RouteDeploymentMonth
        scope={SCOPE}
        month="2026-12-01"
        today="2026-12-12"
        onMonthChange={fn()}
        onDay={fn()}
        onDeploy={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: /December 13/ }),
    )
    await canvas.findByText('Already covered', { exact: true })
    expect(canvas.getByRole('button', { name: 'Move run' })).toBeEnabled()
    expect(canvas.getByRole('button', { name: 'Remove stops' })).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Skip run' }))
    const dialog = within(
      await canvas.findByRole('region', { name: 'Skip published run' }),
    )
    await userEvent.click(
      dialog.getByRole('button', { name: 'Skip published run' }),
    )
    await waitFor(() =>
      expect(skippedCoveredRun).toHaveBeenCalledWith(
        expect.objectContaining({
          savedRouteId: LAWN,
          occurrenceDate: DATE,
          revision: 2,
          action: 'skip',
        }),
      ),
    )
  },
}

export const SingleRouteMovedAcrossMonths: Story = {
  render: () => (
    <StoryServer
      monthData={{
        ...coveredMonth,
        entries: coveredMonth.entries.map((entry) =>
          entry.savedRouteId === LAWN
            ? { ...entry, occurrenceDate: '2026-11-30' }
            : entry,
        ),
      }}
    >
      <RouteDeploymentMonth
        scope={SCOPE}
        savedRouteId={LAWN}
        month="2026-12-01"
        today={DATE}
        onMonthChange={fn()}
        onDay={fn()}
        onDeploy={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(/Moved from/)
    expect(canvas.queryByText('Archived snow loop')).not.toBeInTheDocument()
    expect(
      canvas.getByRole('button', { name: 'Review deployment' }),
    ).toBeEnabled()
  },
}

const skippedProjection = fn()
export const DismissRunAction: Story = {
  render: () => (
    <StoryServer onSave={skippedProjection}>
      <RouteDeploymentMonth
        savedRouteId={LAWN}
        scope={SCOPE}
        month="2026-12-01"
        today={DATE}
        onDismiss={fn()}
        onMonthChange={fn()}
        onDay={fn()}
        onDeploy={fn()}
      />
    </StoryServer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const skip = () => canvas.findByRole('button', { name: 'Skip' })
    const panel = () =>
      canvas.queryByRole('region', { name: 'Skip projected run' })
    await userEvent.click(await skip())
    await userEvent.click(await canvas.findByRole('button', { name: 'Cancel' }))
    expect(panel()).not.toBeInTheDocument()
    expect(await skip()).toBeEnabled()
    await userEvent.click(await skip())
    await userEvent.click(canvas.getByRole('button', { name: /December 14/ }))
    expect(panel()).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: /December 13/ }))
    expect(panel()).not.toBeInTheDocument()
    await userEvent.click(await skip())
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Skip projected run' }),
    )
    await waitFor(() =>
      expect(skippedProjection).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'skip', occurrenceDate: DATE }),
      ),
    )
    await waitFor(() => expect(panel()).not.toBeInTheDocument())
    expect(await skip()).toBeEnabled()
  },
}
