import { fmtTime } from '#/components/crm/format'
import type { VisitStop } from '#/components/crm/route'
import type { JobRow } from '#/integrations/jobs/model'
import type { StopStatus } from './types'

export function stopStatus(status: JobRow['status']): StopStatus {
  if (status === 'completed') return 'completed'
  if (status === 'in_progress') return 'in-progress'
  return 'scheduled'
}

export function visitAddress(job: JobRow) {
  return [job.address, job.city, job.region, 'Canada']
    .filter(Boolean)
    .join(', ')
}

/** How the route map words a stop on the calendar. */
export function describeVisit({ job }: VisitStop) {
  const address = visitAddress(job)
  return {
    pin: `${job.clientName}, ${fmtTime(job.start)}, ${address}`,
    title: job.clientName,
    detail: address,
  }
}
