import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { inferRouterInputs } from '@trpc/server'

import {
  Alert,
  Field,
  SelectInput,
  TextArea,
  TextInput,
} from '#/components/crm/ui'
import { useClients } from '#/integrations/clients/clients'
import type { OrgScope } from '#/integrations/routes/routes'
import { useServices } from '#/integrations/services/services'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'

export type RouteJob = {
  latitude?: number | null
  longitude?: number | null
  frequency?: string | null
  needsConversion?: boolean
  alternate?: boolean
  id: string
  title: string
  clientName: string | null
  address: string | null
}
export type JobSetup = inferRouterInputs<TRPCRouter>['jobs']['createServiceJob']

export function RouteServiceJobForm({
  scope,
  formId,
  today,
  createJob,
  error,
  pending,
  onCreated,
  allowStandalone = false,
}: {
  allowStandalone?: boolean
  formId: string
  scope: OrgScope
  today: string
  createJob: (input: JobSetup) => Promise<{ id: string }>
  error?: string
  pending: boolean
  onCreated: (job: RouteJob) => void
}) {
  const trpc = useTRPC()
  const clients = useClients()
  const services = useServices()
  const [clientId, setClient] = useState('')
  const [propertyId, setProperty] = useState('')
  const [serviceId, setService] = useState('')
  const [price, setPrice] = useState('')
  const [duration, setDuration] = useState('')
  const [standalone, setStandalone] = useState(false)
  const [startDate, setStart] = useState('')
  const [endDate, setEnd] = useState('')
  const [instructions, setInstructions] = useState('')
  const [windowStart, setWindowStart] = useState('')
  const [windowMinutes, setWindowMinutes] = useState('')
  const properties = useQuery({
    ...trpc.clients.properties.list.queryOptions({ ...scope.input, clientId }),
    enabled: scope.enabled && !!clientId,
  })
  const catalog = (services.data ?? []).filter(
    (service) =>
      service.is_active &&
      (allowStandalone || service.frequency !== 'one_time'),
  )
  const selected = catalog.find((service) => service.id === serviceId)
  const frequency = selected?.frequency
  const oneTime = frequency === 'one_time'
  const isStanding = frequency === 'as_needed'
  const loadError = clients.error ?? services.error ?? properties.error

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !selected) return
    const client = clients.data?.find((item) => item.id === clientId)
    const property = properties.data?.find((item) => item.id === propertyId)
    if (!client || !property) return
    void createJob({
      ...scope.input,
      clientId,
      propertyId,
      serviceId,
      kind: oneTime ? 'one_off' : isStanding ? 'as_needed' : 'recurring',
      mode: standalone && !oneTime ? 'standalone' : 'awaiting',
      startDate: oneTime ? null : startDate || null,
      endDate: oneTime ? undefined : endDate || undefined,
      priceCents: Math.round(Number(price) * 100),
      durationMinutes: Number(duration),
      instructions: instructions.trim() || undefined,
      windowStart: windowStart || undefined,
      windowMinutes: windowStart ? Number(windowMinutes) : undefined,
    })
      .then((result) => {
        onCreated({
          id: result.id,
          frequency,
          title: selected.name,
          clientName: client.display_name,
          address: property.address_line1,
          latitude: property.latitude,
          longitude: property.longitude,
        })
      })
      .catch(() => {
        // The mutation error stays in the form.
      })
  }

  return (
    <form id={formId} onSubmit={submit} className="space-y-4">
      {error && (
        <Alert title="Couldn’t create the service job" tone="danger">
          {error}
        </Alert>
      )}
      {loadError && (
        <Alert
          title="Couldn’t load job setup"
          tone="danger"
          action={
            <button
              type="button"
              className="underline"
              onClick={() => {
                if (clients.isError) void clients.refetch()
                if (services.isError) void services.refetch()
                if (properties.isError && clientId) void properties.refetch()
              }}
            >
              Retry
            </button>
          }
        >
          {loadError.message}
        </Alert>
      )}
      {services.isSuccess && catalog.length === 0 && (
        <Alert tone="info" title="No matching services">
          Add an active service with a matching frequency in Services before
          creating a service job.
        </Alert>
      )}
      <fieldset disabled={pending} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Customer" htmlFor={`${formId}-client`}>
            <SelectInput
              id={`${formId}-client`}
              required
              value={clientId}
              disabled={clients.isPending}
              onChange={(e) => {
                setClient(e.target.value)
                setProperty('')
              }}
            >
              <option value="">
                {clients.isPending ? 'Loading customers…' : 'Select a customer'}
              </option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.display_name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Property" htmlFor={`${formId}-property`}>
            <SelectInput
              id={`${formId}-property`}
              required
              value={propertyId}
              disabled={!clientId || properties.isPending}
              onChange={(e) => setProperty(e.target.value)}
            >
              <option value="">
                {!clientId
                  ? 'Select a customer first'
                  : properties.isPending
                    ? 'Loading properties…'
                    : properties.data?.length
                      ? 'Select a property'
                      : 'No properties for this customer'}
              </option>
              {properties.data?.map((property) => (
                <option key={property.id} value={property.id}>
                  {property.address_line1}, {property.city}
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
        <Field
          label="Service"
          htmlFor={`${formId}-service`}
          hint={
            oneTime
              ? 'This job waits in the backlog without a date or crew.'
              : !standalone
                ? 'The route sets visit dates. Agreement dates are optional.'
                : isStanding
                  ? 'Visits are created when a saved route is deployed.'
                  : frequency === 'monthly'
                    ? 'Due monthly on the day of the first service date.'
                    : frequency === 'biweekly'
                      ? 'Due every other week on the weekday of the first service date.'
                      : frequency === 'weekly'
                        ? 'Due weekly on the weekday of the first service date.'
                        : undefined
          }
        >
          <SelectInput
            id={`${formId}-service`}
            required
            value={serviceId}
            disabled={services.isPending}
            onChange={(e) => {
              const service = catalog.find((item) => item.id === e.target.value)
              setService(e.target.value)
              setPrice(
                service ? (service.default_price_cents / 100).toFixed(2) : '',
              )
              setDuration(
                service ? String(service.default_duration_minutes) : '',
              )
            }}
          >
            <option value="">
              {services.isPending ? 'Loading services…' : 'Select a service'}
            </option>
            {catalog.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </SelectInput>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {allowStandalone && !oneTime && (
            <Field label="Scheduling" htmlFor={formId + '-mode'}>
              <SelectInput
                id={formId + '-mode'}
                value={standalone ? 'standalone' : 'awaiting'}
                onChange={(e) => {
                  const independent = e.target.value === 'standalone'
                  setStandalone(independent)
                  setStart(independent ? today : '')
                }}
              >
                <option value="awaiting">Awaiting assignment</option>
                <option value="standalone">Standalone</option>
              </SelectInput>
            </Field>
          )}
          {!oneTime && (
            <>
              <Field
                label={
                  !standalone
                    ? 'Agreement start (optional)'
                    : isStanding
                      ? 'Agreement start'
                      : 'First service date'
                }
                htmlFor={`${formId}-job-start`}
              >
                <TextInput
                  id={`${formId}-job-start`}
                  type="date"
                  required={standalone}
                  value={startDate}
                  onChange={(e) => setStart(e.target.value)}
                />
              </Field>
              <Field
                label="Last service date (optional)"
                htmlFor={`${formId}-job-end`}
              >
                <TextInput
                  id={`${formId}-job-end`}
                  type="date"
                  min={startDate || undefined}
                  value={endDate}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label="Price per visit ($)" htmlFor={`${formId}-price`}>
            <TextInput
              id={`${formId}-price`}
              type="number"
              required
              min={0}
              max={9_999_999.99}
              step=".01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </Field>
          <Field label="Duration (minutes)" htmlFor={`${formId}-duration`}>
            <TextInput
              id={`${formId}-duration`}
              type="number"
              required
              min={1}
              max={1440}
              step={1}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </Field>
          <Field
            label="Arrival window start (optional)"
            htmlFor={`${formId}-window-start`}
          >
            <TextInput
              id={`${formId}-window-start`}
              type="time"
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
          </Field>
          {windowStart && (
            <Field
              label="Arrival window length (minutes)"
              htmlFor={`${formId}-window-length`}
            >
              <TextInput
                id={`${formId}-window-length`}
                type="number"
                required
                min={1}
                max={1440}
                step={1}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(e.target.value)}
              />
            </Field>
          )}
        </div>
        <Field
          label="Crew instructions (optional)"
          htmlFor={`${formId}-instructions`}
        >
          <TextArea
            id={`${formId}-instructions`}
            maxLength={4000}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </Field>
      </fieldset>
    </form>
  )
}
