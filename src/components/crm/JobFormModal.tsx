import { useState } from 'react'
import { CalendarPlus } from 'lucide-react'

import { useTenant } from '#/mocks/crm-store'
import { SampleDataNote } from '#/mocks/SampleDataBadge'
import { inSeason } from '#/integrations/services/types'
import {
  Btn,
  CheckPill,
  Field,
  Modal,
  SelectInput,
  TextArea,
  TextInput,
} from './ui'
import { addDays, money, parseDate, todayISO } from './format'
import JobClientFields from './JobClientFields'
import { useActiveOrgId, useRole } from '#/integrations/organization/use-role'
import type { Job } from '#/mocks/crm-types'

type Recurrence = Job['recurrence']

type JobFormProps = {
  open: boolean
  onClose: () => void
  defaults?: {
    date?: string
    start?: string
    crew_id?: string | null
    client_id?: string
  }
}

export default function JobFormModal(props: JobFormProps) {
  const organizationId = useActiveOrgId()
  const access = useRole()
  if (
    !organizationId ||
    !access.can('manageClients') ||
    !access.can('manageJobs')
  ) {
    return null
  }
  return <JobForm key={organizationId} {...props} />
}

function JobForm({ open, onClose, defaults }: JobFormProps) {
  const t = useTenant()
  const [serviceIds, setServiceIds] = useState<Array<string>>([])
  const [date, setDate] = useState(defaults?.date ?? addDays(todayISO(), 1))
  const [start, setStart] = useState(defaults?.start ?? '09:00')
  const [crewId, setCrewId] = useState<string>(defaults?.crew_id ?? '')
  const [recurrence, setRecurrence] = useState<Recurrence>('one_time')
  const [notes, setNotes] = useState('')
  const [priceOverride, setPriceOverride] = useState<string>('')

  const month = parseDate(date).getMonth() + 1
  const services = t.services.filter((s) => s.is_active)
  const chosen = services.filter((s) => serviceIds.includes(s.id))
  const suggestedPrice = chosen.reduce((s, x) => s + x.default_price_cents, 0)
  const duration = Math.max(
    30,
    chosen.reduce((s, x) => s + x.default_duration_minutes, 0),
  )
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={640}
      title="Schedule a job"
      subtitle="Pick the client, services, and when the crew should be there."
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn icon={CalendarPlus} disabled>
            Schedule job
          </Btn>
        </>
      }
    >
      <JobClientFields initialClientId={defaults?.client_id} />
      <SampleDataNote>
        Services and crews use sample data. Appointment scheduling is currently
        unavailable.
      </SampleDataNote>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Services"
          className="sm:col-span-2"
          hint="Out-of-season services are marked."
        >
          <div className="flex flex-wrap gap-2">
            {services.map((s) => (
              <CheckPill
                key={s.id}
                checked={serviceIds.includes(s.id)}
                onChange={(v) =>
                  setServiceIds((ids) =>
                    v ? [...ids, s.id] : ids.filter((x) => x !== s.id),
                  )
                }
              >
                {s.name}
                {!inSeason(s, month) && (
                  <span className="text-[11px] font-medium text-(--clay)">
                    off-season
                  </span>
                )}
              </CheckPill>
            ))}
          </div>
        </Field>
        <Field label="Date">
          <TextInput
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Start time">
          <TextInput
            type="time"
            step={900}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="Crew">
          <SelectInput
            value={crewId}
            onChange={(e) => setCrewId(e.target.value)}
          >
            <option value="">Assign later</option>
            {t.crews
              .filter((c) => c.memberIds.length > 0)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </SelectInput>
        </Field>
        <Field label="Repeats">
          <SelectInput
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as Recurrence)}
          >
            <option value="one_time">Does not repeat</option>
            <option value="weekly">Weekly (next 8 visits)</option>
            <option value="biweekly">Every 2 weeks (next 4 visits)</option>
            <option value="monthly">Monthly (next 3 visits)</option>
          </SelectInput>
        </Field>
        <Field
          label="Price per visit"
          hint={
            suggestedPrice
              ? `Catalog price ${money(suggestedPrice)}`
              : 'Select services to price the job'
          }
        >
          <TextInput
            type="number"
            min={0}
            step="0.01"
            placeholder={(suggestedPrice / 100).toFixed(2)}
            value={priceOverride}
            onChange={(e) => setPriceOverride(e.target.value)}
          />
        </Field>
        <Field label="Estimated duration">
          <TextInput
            value={`${Math.floor(duration / 60)}h ${duration % 60}m`}
            readOnly
          />
        </Field>
        <Field label="Notes for the crew" className="sm:col-span-2">
          <TextArea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Gate code, parking, special instructions…"
          />
        </Field>
      </div>
    </Modal>
  )
}
