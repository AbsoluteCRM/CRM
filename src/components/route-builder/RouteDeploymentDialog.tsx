import { DeploymentOutlook } from './DeploymentOutlook'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { z } from 'zod'
import type { inferRouterInputs } from '@trpc/server'

import {
  fmtDate,
  fmtLongDate,
  fmtTime,
  startOfMonth,
} from '#/components/crm/format'
import {
  Alert,
  Badge,
  Btn,
  Field,
  Modal,
  SelectInput,
  TextInput,
} from '#/components/crm/ui'
import type { Tone } from '#/components/crm/ui'
import type { Crew } from '#/integrations/crews/crews'
import { localDateTime } from '#/integrations/jobs/model'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import type { DeploymentPreview } from '#/integrations/routes/saved-routes'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import type { DeploymentSelection } from './RouteDeploymentMonth'

type ReviewItem = DeploymentPreview['items'][number]
type DeployInput = inferRouterInputs<TRPCRouter>['routes']['deployDefinition']

const actionText: Record<ReviewItem['action'], [string, Tone]> = {
  create: ['Create visit', 'violet'],
  reuse: ['Add existing visit', 'sky'],
  move: ['Move and add visit', 'violet'],
  attached: ['Already on route', 'green'],
  blocked: ['Needs attention', 'warning'],
  excluded: ['Excluded', 'gray'],
}

const reasonText: Record<string, string> = {
  off_cycle:
    'No service falls on this run. Choose a suggested date to include one.',
  no_remaining_service: 'No remaining service in this agreement.',
  multiple_occurrences:
    'Multiple visits match this run. Choose one suggested date.',
  one_off_scheduled: 'This one-time job is already scheduled or closed.',
  job_inactive: 'The service agreement is inactive.',
  outside_agreement: 'This date falls outside the service agreement.',
  visit_choice_changed:
    'The selected visit changed. Choose an available visit.',
  choose_visit: 'More than one visit is scheduled. Select the visit to add.',
  visit_closed: 'The visit is closed or underway.',
  visit_routed: 'The visit is assigned to another route.',
  visit_edited: 'This visit has individual edits. Reschedule it separately.',
  visit_moved: 'This occurrence already has a visit on another date.',
  legacy_occurrence:
    'This occurrence already has a visit on an alternate date.',
  unsupported_recurrence:
    'Schedule this visit from Jobs before adding it to the route.',
  not_due: 'This job is not due on the selected date.',
}

export function RouteDeploymentDialog({
  selection,
  scope,
  crews,
  timezone,
  onClose,
  onDay,
}: {
  selection: DeploymentSelection
  scope: OrgScope
  crews: Array<Crew>
  timezone: string
  onClose: () => void
  onDay: (date: string, routeId: string, feedback: string) => void
}) {
  const id = useId()
  const trpc = useTRPC()
  const [date, setDate] = useState(selection.date)
  const [linkedOccurrence, setLinkedOccurrence] = useState('')
  const [chosenCrew, setChosenCrew] = useState(selection.crewId)
  const detail = useQuery({
    ...trpc.routes.savedDetail.queryOptions({
      ...scope.input,
      savedRouteId: selection.id,
    }),
    enabled: scope.enabled,
  })
  const [consent, setConsent] = useState<Record<string, string>>({})
  const [sources, setSources] = useState<Record<string, string>>({})
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [confirmedReview, setConfirmedReview] = useState('')
  const [attempt, setAttempt] = useState<DeployInput>()
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState('')
  const inFlight = useRef(false)
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const validDate = z.iso.date().safeParse(date).success
  const calendarSelection = !!selection.occurrenceDate
  const calendar = useQuery({
    ...trpc.routes.deploymentMonth.queryOptions({
      ...scope.input,
      month: startOfMonth(validDate ? date : selection.date),
    }),
    enabled: scope.enabled && validDate && !calendarSelection,
  })
  const calendarMonth = calendar.data
  const occurrences =
    calendarMonth?.entries.filter((entry) => {
      const routeStatus = calendarMonth.routes.find(
        (route) => route.routeId === entry.routeId,
      )?.status
      return (
        entry.date === date &&
        entry.savedRouteId === selection.id &&
        entry.occurrenceDate &&
        entry.canReview &&
        routeStatus !== 'in_progress' &&
        routeStatus !== 'completed' &&
        (entry.status === 'projected' ||
          entry.status === 'draft' ||
          entry.status === 'published' ||
          entry.status === 'covered' ||
          entry.status === 'changed')
      )
    }) ?? []
  const occurrenceDate =
    selection.occurrenceDate || linkedOccurrence || undefined
  const activeCrews = crews.filter((crew) => !crew.disabled_at)
  const base = {
    ...scope.input,
    savedRouteId: selection.id,
    date,
    occurrenceDate,
    choices,
    agreementOverrides: Object.keys(consent).length ? consent : undefined,
    sources: Object.keys(sources).length ? sources : undefined,
  }
  const recommendations = useQuery({
    ...trpc.routes.previewDeployment.queryOptions(base),
    enabled: scope.enabled && validDate && chosenCrew === undefined,
  })
  const suggestedCrew = recommendations.data?.suggestedCrewId
  const automaticCrew = activeCrews.find(
    (crew) => crew.id === suggestedCrew,
  )?.id
  const crewId = chosenCrew ?? automaticCrew ?? ''
  const preview = useQuery({
    ...trpc.routes.previewDeployment.queryOptions({ ...base, crewId }),
    enabled: scope.enabled && validDate && !!crewId,
  })
  const review = crewId ? preview.data : recommendations.data
  const committedPreview = crewId ? preview.data : undefined
  const items = review?.items ?? []
  const toAttach = items.filter(
    (item) =>
      item.action === 'reuse' ||
      item.action === 'move' ||
      item.action === 'create',
  ).length
  const covered =
    !!occurrenceDate &&
    items.some((item) => item.action === 'attached') &&
    !items.some((item) => item.action === 'blocked')
  const published =
    committedPreview?.routeStatus === 'published' && toAttach > 0
  const locked =
    committedPreview?.routeStatus === 'in_progress' ||
    committedPreview?.routeStatus === 'completed'
  const reviewKey = committedPreview ? JSON.stringify(committedPreview) : ''
  const allowPublished = published && confirmedReview === reviewKey
  const error = crewId ? preview.error : recommendations.error
  const working = crewId ? preview.isFetching : recommendations.isFetching
  const deploy = useMutation(trpc.routes.deployDefinition.mutationOptions())
  const pending = deploy.isPending || refreshing
  const inputsLocked = pending || attempt !== undefined
  const canDeploy =
    !!committedPreview &&
    !!date &&
    !!crewId &&
    !error &&
    !working &&
    !locked &&
    (toAttach > 0 || covered) &&
    (!published || allowPublished)

  function resetSelections() {
    setChoices({})
    setConsent({})
    setSources({})
    setConfirmedReview('')
    setNotice('')
    deploy.reset()
  }

  async function submit(input: DeployInput) {
    if (inFlight.current) return
    inFlight.current = true
    setAttempt(input)
    setNotice('')
    try {
      const result = await deploy.mutateAsync(input)
      if (result.status === 'no_changes' || !result.routeId) {
        setAttempt(undefined)
        setNotice('No stops were added to the route.')
        return
      }
      await invalidate({ date: input.date })
      const count = result.visitIds.length
      onDay(
        input.date,
        result.routeId,
        result.status === 'covered'
          ? `${selection.name} marked as already covered.`
          : `${count} ${count === 1 ? 'stop added' : 'stops added'} from ${selection.name}.`,
      )
    } catch (failure) {
      // Preserve the reviewed request after a transport error in case the server
      // committed it before the response was lost.
      if (typeof failure === 'object' && failure && 'data' in failure) {
        const problem = failure.data
        if (
          problem &&
          typeof problem === 'object' &&
          'code' in problem &&
          [
            'CONFLICT',
            'PRECONDITION_FAILED',
            'NOT_FOUND',
            'BAD_REQUEST',
            'FORBIDDEN',
          ].includes(String(problem.code))
        ) {
          setAttempt(undefined)
          setConfirmedReview('')
          setRefreshing(true)
          try {
            await (crewId ? preview : recommendations).refetch()
          } finally {
            setRefreshing(false)
          }
        }
      }
    } finally {
      inFlight.current = false
    }
  }

  function confirm() {
    if (attempt) {
      void submit(attempt)
    } else if (canDeploy) {
      void submit({
        ...base,
        crewId,
        review: committedPreview,
        requestId: crypto.randomUUID(),
        allowPublished,
      })
    }
  }

  const crewHint =
    review?.defaultCrewId &&
    activeCrews.find((crew) => crew.id === review.defaultCrewId)
  const suggestions = (review?.suggestions ?? [])
    .map((item) => ({
      ...item,
      crew: activeCrews.find((member) => member.id === item.crewId),
    }))
    .filter((item) => item.crew)
  const regions = suggestions.map((item) => {
    const areas = item.areas
    return `${item.crew?.name} · ${item.count} ${item.count === 1 ? 'stop' : 'stops'}${areas.length > 0 ? ` in ${areas.join(', ')}` : ''}`
  })
  const button =
    attempt && deploy.isError
      ? 'Retry deployment'
      : covered && toAttach === 0
        ? 'Mark as covered'
        : published
          ? 'Add to published route'
          : 'Deploy route'

  return (
    <Modal
      open
      width={730}
      title={`Deploy ${selection.name}`}
      onClose={() => {
        if (!pending && !inFlight.current) onClose()
      }}
      footer={
        <>
          <Btn variant="outline" disabled={pending} onClick={onClose}>
            Cancel
          </Btn>
          <Btn disabled={pending || (!attempt && !canDeploy)} onClick={confirm}>
            {pending
              ? refreshing
                ? 'Refreshing preview…'
                : 'Deploying…'
              : button}
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        {deploy.isError && (
          <Alert
            tone="danger"
            title="Couldn’t confirm deployment"
            action={
              attempt ? (
                <Btn
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setAttempt(undefined)
                    setConfirmedReview('')
                    deploy.reset()
                    void (crewId ? preview : recommendations).refetch()
                  }}
                >
                  Review again
                </Btn>
              ) : undefined
            }
          >
            {deploy.error.message}
            {!attempt && ' Review the updated preview before deploying again.'}
          </Alert>
        )}
        {notice && <Alert tone="info" title={notice} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Deployment date" htmlFor={`${id}-date`}>
            <TextInput
              id={`${id}-date`}
              type="date"
              required
              value={date}
              readOnly={calendarSelection}
              disabled={inputsLocked}
              onChange={(event) => {
                setDate(event.target.value)
                setLinkedOccurrence('')
                resetSelections()
              }}
            />
          </Field>
          <Field
            label="Crew"
            htmlFor={`${id}-crew`}
            hint={crewHint ? `Saved default: ${crewHint.name}` : undefined}
          >
            <SelectInput
              id={`${id}-crew`}
              value={crewId}
              disabled={inputsLocked}
              onChange={(event) => {
                setChosenCrew(event.target.value || undefined)
                resetSelections()
              }}
            >
              <option value="">
                {activeCrews.length ? 'Choose a crew' : 'No active crews'}
              </option>
              {activeCrews.map((crew) => (
                <option key={crew.id} value={crew.id}>
                  {crew.name}
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
        {occurrenceDate && occurrenceDate !== date && (
          <p className="text-sm text-(--ink-3)">
            Linked to the projected run from {fmtLongDate(occurrenceDate)}.
          </p>
        )}
        {!calendarSelection && occurrences.length > 0 && (
          <Field label="Link to a scheduled run" htmlFor={`${id}-occurrence`}>
            <SelectInput
              id={`${id}-occurrence`}
              disabled={inputsLocked}
              value={linkedOccurrence}
              onChange={(event) => {
                const occurrence = occurrences.find(
                  (run) => run.occurrenceDate === event.target.value,
                )
                setLinkedOccurrence(event.target.value)
                if (occurrence?.crewId) setChosenCrew(occurrence.crewId)
                resetSelections()
              }}
            >
              <option value="">Deploy independently</option>
              {occurrences.map((occurrence) => (
                <option
                  key={occurrence.occurrenceDate}
                  value={occurrence.occurrenceDate ?? ''}
                >
                  {fmtLongDate(occurrence.occurrenceDate ?? date)}
                  {occurrence.routeId ? ' · Existing deployment' : ''}
                </option>
              ))}
            </SelectInput>
          </Field>
        )}
        {!calendarSelection && calendar.isError && (
          <Alert
            tone="warning"
            title="Couldn’t check projected runs"
            action={
              <Btn
                size="sm"
                variant="outline"
                onClick={() => void calendar.refetch()}
              >
                Retry
              </Btn>
            }
          >
            You can still deploy independently.
          </Alert>
        )}
        {occurrenceDate && detail.data?.schedule && validDate && (
          <DeploymentOutlook
            key={occurrenceDate}
            today={localDateTime(new Date().toISOString(), timezone).date}
            review={review}
            input={{
              ...base,
              crewId: crewId || undefined,
              revision: detail.data.revision,
              schedule: detail.data.schedule,
              jobIds: detail.data.jobs.map((j) => j.id),
            }}
          />
        )}
        {error ? (
          <Alert
            tone="danger"
            title="Couldn’t load the deployment preview"
            action={
              <Btn
                size="sm"
                variant="outline"
                onClick={() =>
                  void (crewId ? preview : recommendations).refetch()
                }
              >
                Retry
              </Btn>
            }
          >
            {error.message}
            {Object.keys(sources).length > 0 && (
              <Btn size="sm" variant="outline" onClick={resetSelections}>
                Reset suggested dates
              </Btn>
            )}
          </Alert>
        ) : (
          working &&
          !review && (
            <p role="status" className="text-sm text-(--ink-3)">
              Loading stop preview…
            </p>
          )
        )}
        {review && (
          <>
            {regions.length > 0 ? (
              <p className="rounded-xl bg-(--sage) px-3 py-2 text-sm text-(--ink-2)">
                {review.suggestedCrewId
                  ? 'Suggested crew coverage'
                  : 'Service-area coverage'}{' '}
                · {regions.join(' | ')}.
              </p>
            ) : (
              <p className="text-sm text-(--ink-3)">
                No crew suggestion for these stops on this date.
              </p>
            )}
            {locked && (
              <Alert tone="warning" title="The crew’s daily route is locked">
                Choose another date or crew to deploy.
              </Alert>
            )}
            {!locked && crewId && !!committedPreview?.routeId && !published && (
              <p className="text-sm text-(--ink-2)">
                Eligible stops will be added after the existing stops on the
                crew’s daily route.
              </p>
            )}
            {published && (
              <Alert tone="warning" title="This route is already published">
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={allowPublished}
                    disabled={inputsLocked}
                    onChange={(event) =>
                      setConfirmedReview(event.target.checked ? reviewKey : '')
                    }
                  />
                  <span>
                    Add these stops now. The crew will see the additions
                    immediately.
                  </span>
                </label>
              </Alert>
            )}
            {!locked && crewId && toAttach === 0 && !covered && (
              <Alert tone="info" title="No new stops to add">
                Review the stop details or choose another date or crew.
              </Alert>
            )}
            {!locked && crewId && toAttach === 0 && covered && (
              <Alert
                tone="info"
                title="All due stops are already on this route"
              >
                Mark the projected run as covered to record it in the calendar.
              </Alert>
            )}
            <section aria-label="Stop preview">
              {detail.isError && (
                <Alert title="Couldn’t load service schedules" tone="danger">
                  {detail.error.message}
                </Alert>
              )}
              <h3 className="mb-2 text-sm font-semibold">Stop preview</h3>
              {items.length === 0 ? (
                <p className="text-sm text-(--ink-3)">
                  This saved route has no jobs. Add jobs in Saved routes.
                </p>
              ) : (
                <ol className="divide-y divide-(--line) rounded-xl border border-(--line)">
                  {items.map((item, index) => (
                    <li className="p-3" key={item.jobId}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold">
                          {index + 1}. {item.title}
                        </p>
                        <Badge tone={actionText[item.action][1]}>
                          {actionText[item.action][0]}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-(--ink-3)">
                        {[item.clientName, item.address]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {detail.data?.jobs.some(
                        (j) => j.id === item.jobId && j.kind === 'recurring',
                      ) && (
                        <div className="mt-2 space-y-1 text-xs">
                          {item.sourceDate &&
                            item.reason !== 'outside_agreement' && (
                              <p>
                                Suggested {item.sourceDate} · Service on {date}
                              </p>
                            )}
                          <Field
                            label={'Override suggested date for ' + item.title}
                            htmlFor={id + '-source-' + item.jobId}
                          >
                            <TextInput
                              type="date"
                              id={id + '-source-' + item.jobId}
                              disabled={inputsLocked}
                              value={sources[item.jobId] ?? ''}
                              onChange={(e) => {
                                const value = e.target.value
                                const next = { ...sources }
                                if (value) next[item.jobId] = value
                                else delete next[item.jobId]
                                const visits = { ...choices }
                                delete visits[item.jobId]
                                setChoices(visits)
                                setConsent((current) => {
                                  const changed = { ...current }
                                  delete changed[item.jobId]
                                  return changed
                                })
                                setSources(next)
                                setConfirmedReview('')
                              }}
                            />
                          </Field>
                          {occurrenceDate &&
                            (item.reason === 'outside_agreement' ||
                              consent[item.jobId]) && (
                              <Alert
                                tone="warning"
                                title="Outside the service agreement"
                              >
                                Choose the original appointment date within the
                                agreement, then confirm the move. Future visits
                                keep their frequency.
                                <label className="mt-2 flex items-start gap-2">
                                  <input
                                    type="checkbox"
                                    disabled={
                                      inputsLocked || !sources[item.jobId]
                                    }
                                    checked={consent[item.jobId] === date}
                                    onChange={(event) => {
                                      const next = { ...consent }
                                      if (event.target.checked)
                                        next[item.jobId] = date
                                      else delete next[item.jobId]
                                      setConsent(next)
                                      setConfirmedReview('')
                                    }}
                                  />{' '}
                                  Allow {item.title}{' '}
                                  {sources[item.jobId] &&
                                    'from ' + sources[item.jobId]}{' '}
                                  on {date} only
                                </label>
                              </Alert>
                            )}
                        </div>
                      )}
                      {item.reason && (
                        <p className="mt-1 text-xs text-(--ink-2)">
                          {reasonText[item.reason] ??
                            'Review this visit before deployment.'}
                        </p>
                      )}
                      {item.existingDate && item.existingDate !== date && (
                        <p className="mt-1 text-xs text-(--ink-3)">
                          Scheduled for {fmtDate(item.existingDate)}
                        </p>
                      )}
                      {item.visitChoices.length > 1 && crewId && (
                        <Field
                          label={`Visit for ${item.title}`}
                          htmlFor={`${id}-${item.jobId}`}
                          className="mt-2"
                        >
                          <SelectInput
                            id={`${id}-${item.jobId}`}
                            disabled={inputsLocked}
                            value={choices[item.jobId] ?? ''}
                            onChange={(event) => {
                              const value = event.target.value
                              setConsent({})
                              setChoices((current) => {
                                const next = { ...current }
                                if (value) next[item.jobId] = value
                                else delete next[item.jobId]
                                return next
                              })
                              setConfirmedReview('')
                            }}
                          >
                            <option value="">Choose a visit</option>
                            {item.visitChoices.map((visit, visitIndex) => (
                              <option key={visit.id} value={visit.id}>
                                Visit {visitIndex + 1} ·{' '}
                                {visit.windowStart
                                  ? fmtTime(
                                      localDateTime(visit.windowStart, timezone)
                                        .time,
                                    )
                                  : 'No arrival window'}{' '}
                                · {visit.status.replaceAll('_', ' ')}
                              </option>
                            ))}
                          </SelectInput>
                        </Field>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  )
}
