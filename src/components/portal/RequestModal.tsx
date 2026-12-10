import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'

import {
  Alert,
  Btn,
  Field,
  Modal,
  TextArea,
  TextInput,
} from '#/components/crm/ui'
import { useTRPC } from '#/integrations/trpc/react'
import type { PortalService } from '#/server/trusted/portal'
import Turnstile, { TURNSTILE_SITE_KEY } from './Turnstile'
import type { AddressParts } from '#/components/address/address'
import AddressFields from '#/components/address/AddressFields'
import {
  EMPTY_ADDRESS,
  formatAddress,
  isComplete,
} from '#/components/address/address'

export const UNIT_LABEL: Record<string, string> = {
  monthly: 'per month',
  visit: 'per visit',
  hour: 'per hour',
  sqft: 'per sq ft',
  linear_ft: 'per linear ft',
  yard: 'per yard',
  bag: 'per bag',
}

const EMPTY = { name: '', email: '', phone: '', notes: '' }

export default function RequestModal({
  orgSlug,
  orgName,
  open,
  services,
  availableServices,
  onRemove,
  onClose,
  onDone,
}: {
  orgSlug: string
  orgName: string
  open: boolean
  services: Array<PortalService>
  availableServices: Array<PortalService>
  onRemove: (id: string) => void
  onClose: () => void
  onDone: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(EMPTY)
  const [address, setAddress] = useState<AddressParts>(EMPTY_ADDRESS)
  const [website, setWebsite] = useState('')
  const [touched, setTouched] = useState(false)
  const [captcha, setCaptcha] = useState<string | null>(null)
  const [captchaReset, setCaptchaReset] = useState(0)
  const submitting = useRef(false)
  const submit = useMutation(
    trpc.portal.submit.mutationOptions({
      // A Turnstile token works once; get a fresh one before retrying.
      onError: (error) => {
        setCaptcha(null)
        setCaptchaReset((n) => n + 1)
        if (error.data?.code === 'BAD_REQUEST') {
          void queryClient.invalidateQueries(
            trpc.portal.get.queryFilter({ orgSlug }),
          )
        }
      },
      onSettled: () => {
        submitting.current = false
      },
    }),
  )
  const needsCaptcha = Boolean(TURNSTILE_SITE_KEY) && captcha === null
  const availableIds = new Set(availableServices.map(({ id }) => id))
  const hasUnavailable = services.some(({ id }) => !availableIds.has(id))

  const close = () => {
    if (submitting.current) return
    setCaptcha(null)
    if (submit.isSuccess) {
      setForm(EMPTY)
      setAddress(EMPTY_ADDRESS)
      setWebsite('')
      setTouched(false)
      submit.reset()
      onDone()
    } else {
      onClose()
    }
  }

  if (!open) return null

  const emailOk = /^\S+@\S+\.\S+$/.test(form.email.trim())
  const valid = form.name.trim() !== '' && emailOk && isComplete(address)

  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const onSubmit = (e: { preventDefault: () => void }) => {
    e.preventDefault()
    setTouched(true)
    if (
      !valid ||
      needsCaptcha ||
      submitting.current ||
      submit.isSuccess ||
      services.length === 0 ||
      hasUnavailable
    )
      return
    submitting.current = true
    submit.mutate({
      orgSlug,
      serviceIds: services.map(({ id }) => id),
      name: form.name,
      email: form.email,
      phone: form.phone.trim() || null,
      address: formatAddress(address),
      notes: form.notes.trim() || null,
      website,
      captchaToken: captcha,
    })
  }

  if (submit.isSuccess) {
    return (
      <Modal
        open
        onClose={close}
        title="Request sent"
        footer={<Btn onClick={close}>Done</Btn>}
      >
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 className="size-10 text-(--leaf-700)" />
          <p className="text-sm text-(--ink-2)">
            Thanks, {submit.variables.name.trim()}. {orgName} received your
            request and will be in touch at {submit.variables.email.trim()}.
          </p>
          <ul
            aria-label="Requested services"
            className="space-y-1 text-sm font-semibold"
          >
            {services.map(({ id, name }) => (
              <li key={id}>{name}</li>
            ))}
          </ul>
          <p className="max-w-sm text-xs text-(--ink-3)">
            Next, the team reviews your request and emails you an estimate. When
            you approve it, they add you as a client and schedule the work.
          </p>
        </div>
      </Modal>
    )
  }

  const invalid = (bad: boolean) =>
    touched && bad ? { 'aria-invalid': true } : {}

  return (
    <Modal
      open
      onClose={close}
      title="Checkout"
      subtitle="Send one request for the services in your cart."
      footer={
        <>
          <Btn variant="ghost" onClick={close} disabled={submit.isPending}>
            Cancel
          </Btn>
          <Btn
            type="submit"
            form="portal-request-form"
            disabled={
              submit.isPending ||
              needsCaptcha ||
              services.length === 0 ||
              hasUnavailable
            }
          >
            {submit.isPending ? 'Sending…' : 'Send request'}
          </Btn>
        </>
      }
    >
      <section aria-labelledby="checkout-services" className="mb-5">
        <h3 id="checkout-services" className="mb-2 text-sm font-bold">
          Cart services
        </h3>
        {services.length === 0 ? (
          <p className="text-sm text-(--ink-2)">
            Your cart is empty. Add services from the catalog to continue.
          </p>
        ) : (
          <ul className="divide-y divide-(--line) rounded-md border border-(--line)">
            {services.map(({ id, name }) => (
              <li
                key={id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <div>
                  <p className="font-semibold">{name}</p>
                  {!availableIds.has(id) && (
                    <p className="text-(--ink-3)">No longer available</p>
                  )}
                </div>
                <Btn
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${name} from cart`}
                  disabled={submit.isPending}
                  onClick={() => {
                    onRemove(id)
                    submit.reset()
                  }}
                >
                  Remove
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form
        id="portal-request-form"
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-4"
      >
        {submit.error && (
          <Alert tone="danger" title="We couldn't send your request">
            {submit.error.message}
          </Alert>
        )}
        <Field label="Your name" htmlFor="pr-name">
          <TextInput
            id="pr-name"
            autoComplete="name"
            maxLength={200}
            value={form.name}
            onChange={set('name')}
            {...invalid(form.name.trim() === '')}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Email"
            htmlFor="pr-email"
            hint={touched && !emailOk ? 'Enter a valid email' : undefined}
          >
            <TextInput
              id="pr-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              value={form.email}
              onChange={set('email')}
              {...invalid(!emailOk)}
            />
          </Field>
          <Field label="Phone (optional)" htmlFor="pr-phone">
            <TextInput
              id="pr-phone"
              type="tel"
              autoComplete="tel"
              maxLength={40}
              value={form.phone}
              onChange={set('phone')}
            />
          </Field>
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-bold">Service address</legend>
          <AddressFields
            idPrefix="pr"
            value={address}
            onChange={setAddress}
            touched={touched}
            autoFill
          />
        </fieldset>
        <Field label="Notes (optional)" htmlFor="pr-notes">
          <TextArea
            id="pr-notes"
            maxLength={4000}
            placeholder="Gate codes, pets, anything we should know"
            value={form.notes}
            onChange={set('notes')}
          />
        </Field>
        <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
        <div
          aria-hidden
          className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
        >
          <label>
            Website
            <input
              tabIndex={-1}
              autoComplete="off"
              maxLength={200}
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        </div>
      </form>
    </Modal>
  )
}
