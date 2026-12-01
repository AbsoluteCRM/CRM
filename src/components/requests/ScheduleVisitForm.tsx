import { useState } from 'react'
import { CalendarPlus } from 'lucide-react'

import AddressFields, {
  addressComplete,
  toAddressInput,
} from '#/components/clients/AddressFields'
import {
  Alert,
  Btn,
  Card,
  CardHeader,
  Field,
  SelectInput,
  TextInput,
} from '#/components/crm/ui'
import { EMPTY_ADDRESS } from '#/components/portal/AddressAutocomplete'
import { propertyLines } from '#/integrations/clients/properties'
import type { PropertyRow } from '#/integrations/clients/properties'
import type { ScheduleVisitInput } from '#/integrations/requests/requests'

const NEW_PROPERTY = 'new'

export default function ScheduleVisitForm({
  title,
  requestAddress,
  preferredPropertyId,
  properties,
  busy,
  error,
  onCancel,
  onSchedule,
}: {
  title: string
  requestAddress: string
  preferredPropertyId: string | null
  properties: Array<PropertyRow>
  busy: boolean
  error: string | null
  onCancel: () => void
  onSchedule: (input: ScheduleVisitInput) => Promise<void>
}) {
  const [propertyId, setPropertyId] = useState(
    properties.find((p) => p.id === preferredPropertyId)?.id ??
      (properties.length === 0 ? NEW_PROPERTY : ''),
  )
  const [address, setAddress] = useState({
    ...EMPTY_ADDRESS,
    countryCode: 'CA',
  })
  const [date, setDate] = useState('')
  const [duration, setDuration] = useState('60')
  const [start, setStart] = useState('')
  const [windowMinutes, setWindowMinutes] = useState('')
  const [touched, setTouched] = useState(false)
  const newProperty = propertyId === NEW_PROPERTY

  return (
    <Card>
      <CardHeader title="Schedule visit" subtitle={title} />
      <form
        className="grid gap-4 p-5 pt-2"
        onSubmit={(event) => {
          event.preventDefault()
          setTouched(true)
          if (
            busy ||
            (newProperty && !addressComplete(address)) ||
            Boolean(start) !== Boolean(windowMinutes)
          )
            return
          void onSchedule({
            property: newProperty
              ? { address: toAddressInput(address) }
              : { propertyId },
            date,
            duration: Number(duration),
            window: start
              ? { start, minutes: Number(windowMinutes) }
              : undefined,
          })
        }}
      >
        {error && (
          <Alert tone="danger" title="Couldn't schedule the visit">
            {error}
          </Alert>
        )}
        {requestAddress && (
          <p className="text-sm text-(--ink-2)">
            Requested address · {requestAddress}
          </p>
        )}
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <Field label="Service property" htmlFor="dispatch-property">
            <SelectInput
              id="dispatch-property"
              required
              value={propertyId}
              onChange={(event) => setPropertyId(event.target.value)}
            >
              <option value="" disabled>
                Choose a property
              </option>
              {properties.map((property) => {
                const { street, place } = propertyLines(property)
                return (
                  <option key={property.id} value={property.id}>
                    {[property.name, street, place].filter(Boolean).join(' · ')}
                  </option>
                )
              })}
              <option value={NEW_PROPERTY}>Add a property</option>
            </SelectInput>
          </Field>
          {newProperty && (
            <AddressFields
              idPrefix="dispatch"
              value={address}
              onChange={setAddress}
              touched={touched}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Visit date" htmlFor="dispatch-date">
              <TextInput
                id="dispatch-date"
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </Field>
            <Field label="Duration (minutes)" htmlFor="dispatch-duration">
              <TextInput
                id="dispatch-duration"
                type="number"
                min={1}
                max={1440}
                required
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Arrival window start (optional)"
              htmlFor="dispatch-start"
            >
              <TextInput
                id="dispatch-start"
                type="time"
                required={windowMinutes !== ''}
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </Field>
            <Field
              label="Arrival window length (minutes)"
              htmlFor="dispatch-window"
            >
              <TextInput
                id="dispatch-window"
                type="number"
                min={1}
                max={1440}
                required={start !== ''}
                value={windowMinutes}
                onChange={(event) => setWindowMinutes(event.target.value)}
              />
            </Field>
          </div>
        </fieldset>
        <p className="text-sm text-(--ink-3)">
          The visit uses the company’s local time and opens in Route Builder.
        </p>
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Btn>
          <Btn icon={CalendarPlus} disabled={busy} type="submit">
            {busy ? 'Scheduling…' : 'Schedule visit'}
          </Btn>
        </div>
      </form>
    </Card>
  )
}
