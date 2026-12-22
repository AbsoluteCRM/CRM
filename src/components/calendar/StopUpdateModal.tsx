import { useState } from 'react'
import { CheckCircle2, Save } from 'lucide-react'

import {
  Btn,
  Field,
  Modal,
  Segmented,
  SelectInput,
  TextArea,
  TextInput,
} from '#/components/crm/ui'
import { fmtDuration } from '#/components/crm/format'
import { serviceNames } from '#/integrations/jobs/model'
import type { JobRow } from '#/integrations/jobs/model'
import type { StopStatus, StopUpdate } from './types'
import { stopStatus, visitAddress } from './visit'

const DURATIONS = [30, 45, 60, 75, 90, 120, 150, 180, 240]

export const STATUS_LABEL: Record<StopStatus, string> = {
  scheduled: 'Scheduled',
  'in-progress': 'In progress',
  completed: 'Completed',
}

/** Edit a route stop: status, reschedule (date/time/duration), and crew notes. */
export function StopUpdateModal({
  job,
  date,
  canReschedule = true,
  canEditNotes = true,
  completeHint,
  onClose,
  onSave,
}: {
  job: JobRow
  date: string
  canReschedule?: boolean
  /** False shows the crew notes read-only (workers can't write them yet). */
  canEditNotes?: boolean
  /** Extra line shown when the stop is being marked complete. */
  completeHint?: string
  onClose: () => void
  /** Resolves when the save settled; the modal stays open if the parent keeps it open. */
  onSave: (update: StopUpdate) => void | Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<StopUpdate>({
    status: stopStatus(job.status),
    date,
    time: job.start,
    durationMinutes: job.durationMinutes,
    notes: job.notes,
  })
  const set = <TKey extends keyof StopUpdate>(
    key: TKey,
    value: StopUpdate[TKey],
  ) => setForm((f) => ({ ...f, [key]: value }))
  const completing = form.status === 'completed' && job.status !== 'completed'
  const valid = form.date && form.time && form.durationMinutes > 0

  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title={`Update stop · ${job.clientName}`}
      subtitle={`${serviceNames(job)} · ${visitAddress(job)}`}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            icon={completing ? CheckCircle2 : Save}
            disabled={!valid || saving}
            onClick={async () => {
              setSaving(true)
              try {
                await onSave(form)
              } finally {
                setSaving(false)
              }
            }}
          >
            {completing ? 'Mark complete' : 'Save changes'}
          </Btn>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Status" className="sm:col-span-2">
          <Segmented<StopStatus>
            value={form.status}
            onChange={(v) => set('status', v)}
            options={(Object.keys(STATUS_LABEL) as Array<StopStatus>).map(
              (s) => ({ value: s, label: STATUS_LABEL[s] }),
            )}
          />
          {completing && completeHint && (
            <p className="text-xs text-(--leaf-700)">{completeHint}</p>
          )}
        </Field>
        <Field label="Date">
          <TextInput
            type="date"
            value={form.date}
            disabled={!canReschedule}
            onChange={(e) => set('date', e.target.value)}
          />
        </Field>
        <Field label="Start time">
          <TextInput
            type="time"
            step={900}
            value={form.time}
            disabled={!canReschedule}
            onChange={(e) => set('time', e.target.value)}
          />
        </Field>
        <Field label="Duration" className="sm:col-span-2">
          <SelectInput
            value={String(form.durationMinutes)}
            disabled={!canReschedule}
            onChange={(e) => set('durationMinutes', Number(e.target.value))}
          >
            {[...new Set([...DURATIONS, form.durationMinutes])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {fmtDuration(d)}
                </option>
              ))}
          </SelectInput>
        </Field>
        <Field
          label="Notes for the crew"
          className="sm:col-span-2"
          hint={
            !canEditNotes
              ? 'Ask the office to change crew notes.'
              : canReschedule
                ? undefined
                : 'Only managers and dispatchers can reschedule.'
          }
        >
          <TextArea
            value={form.notes}
            readOnly={!canEditNotes}
            onChange={(e) => set('notes', e.target.value)}
            placeholder="Gate code, pets, special instructions…"
          />
        </Field>
      </div>
    </Modal>
  )
}
