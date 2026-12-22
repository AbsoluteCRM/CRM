import type { JobRow } from '#/integrations/jobs/model'

export type StopStatus = 'scheduled' | 'in-progress' | 'completed'

/** What the "Update" dialog can change on a stop. */
export interface StopUpdate {
  status: StopStatus
  date: string // yyyy-MM-dd
  time: string // HH:mm
  durationMinutes: number
  notes: string
}

export interface CalendarDay {
  date: string
  visits: Array<JobRow>
}
