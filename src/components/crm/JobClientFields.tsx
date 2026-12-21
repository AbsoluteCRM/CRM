import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import AddressFields, {
  addressComplete,
  toAddressInput,
} from '#/components/clients/AddressFields'
import { EMPTY_ADDRESS } from '#/components/portal/AddressAutocomplete'
import {
  useClientMutations,
  useClientProperties,
  useClients,
} from '#/integrations/clients/clients'
import { useOrgScope } from '#/integrations/organization/org-query'
import { useTRPC } from '#/integrations/trpc/react'
import { Btn, Field, SelectInput, TextInput } from './ui'

export default function JobClientFields({
  initialClientId,
}: {
  initialClientId?: string
}) {
  const clients = useClients()
  const [clientId, setClientId] = useState(initialClientId ?? '')
  const [adding, setAdding] = useState(false)
  const options = clients.data?.filter((client) => client.status !== 'inactive')
  const client = options?.find((option) => option.id === clientId)

  return (
    <div className="mb-4 grid gap-4">
      <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
        <Field label="Client" htmlFor="job-client">
          <SelectInput
            id="job-client"
            value={client?.id ?? ''}
            disabled={adding || !options?.length}
            onChange={(event) => setClientId(event.target.value)}
          >
            <option value="">
              {clients.isPending
                ? 'Loading clients…'
                : clients.isError && !options
                  ? 'Could not load clients'
                  : options?.length
                    ? 'Select a client'
                    : 'No active clients'}
            </option>
            {options?.map((option) => (
              <option key={option.id} value={option.id}>
                {option.display_name}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Btn
          variant="outline"
          disabled={adding}
          onClick={() => setAdding(true)}
        >
          New client
        </Btn>
      </div>
      {clients.isError && (
        <Btn variant="ghost" onClick={() => void clients.refetch()}>
          Retry loading clients
        </Btn>
      )}
      {adding && (
        <NewClientForm
          onCancel={() => setAdding(false)}
          onSaved={(id) => {
            setClientId(id)
            setAdding(false)
          }}
        />
      )}
      {client && (
        <div hidden={adding}>
          <JobPropertyFields key={client.id} clientId={client.id} />
        </div>
      )}
    </div>
  )
}

function NewClientForm({
  onCancel,
  onSaved,
}: {
  onCancel: () => void
  onSaved: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'individual' | 'company'>('individual')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const saving = useRef(false)
  const { createClient, creating } = useClientMutations()

  return (
    <form
      aria-label="New client"
      className="grid gap-3 rounded-lg border border-(--line) p-3 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!name.trim() || saving.current) return
        saving.current = true
        try {
          const client = await createClient({
            display_name: name.trim(),
            kind,
            email: email.trim() || undefined,
            phone: phone.trim() || undefined,
          })
          onSaved(client.id)
        } catch {
          // The shared mutation displays the error and preserves the draft.
        } finally {
          saving.current = false
        }
      }}
    >
      <Field label="Name" htmlFor="job-client-name">
        <TextInput
          id="job-client-name"
          autoFocus
          required
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field label="Type" htmlFor="job-client-kind">
        <SelectInput
          id="job-client-kind"
          value={kind}
          onChange={(event) =>
            setKind(event.target.value === 'company' ? 'company' : 'individual')
          }
        >
          <option value="individual">Residential</option>
          <option value="company">Commercial</option>
        </SelectInput>
      </Field>
      <Field label="Phone (optional)" htmlFor="job-client-phone">
        <TextInput
          id="job-client-phone"
          type="tel"
          maxLength={40}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
      </Field>
      <Field label="Email (optional)" htmlFor="job-client-email">
        <TextInput
          id="job-client-email"
          type="email"
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Btn variant="ghost" disabled={creating} onClick={onCancel}>
          Cancel
        </Btn>
        <Btn type="submit" disabled={creating || !name.trim()}>
          Save client
        </Btn>
      </div>
    </form>
  )
}

function JobPropertyFields({ clientId }: { clientId: string }) {
  const properties = useClientProperties(clientId)
  const [propertyId, setPropertyId] = useState('')
  const [adding, setAdding] = useState(false)
  const selected = properties.data?.find(
    (property) => property.id === propertyId,
  )

  return (
    <div className="grid gap-3">
      <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
        <Field label="Property" htmlFor="job-property">
          <SelectInput
            id="job-property"
            value={selected?.id ?? ''}
            disabled={adding || !properties.data?.length}
            onChange={(event) => setPropertyId(event.target.value)}
          >
            <option value="">
              {properties.isPending
                ? 'Loading addresses…'
                : properties.isError
                  ? 'Could not load addresses'
                  : properties.data.length
                    ? 'Select an address'
                    : 'No service addresses'}
            </option>
            {properties.data?.map((property) => (
              <option key={property.id} value={property.id}>
                {[
                  property.name,
                  property.address_line1,
                  property.address_line2,
                  property.city,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Btn
          variant="outline"
          disabled={adding}
          onClick={() => setAdding(true)}
        >
          Add address
        </Btn>
      </div>
      {properties.isError && (
        <Btn variant="ghost" onClick={() => void properties.refetch()}>
          Retry loading addresses
        </Btn>
      )}
      {adding && (
        <NewAddressForm
          clientId={clientId}
          onCancel={() => setAdding(false)}
          onSaved={(id) => {
            setPropertyId(id)
            setAdding(false)
          }}
        />
      )}
    </div>
  )
}

function NewAddressForm({
  clientId,
  onCancel,
  onSaved,
}: {
  clientId: string
  onCancel: () => void
  onSaved: (id: string) => void
}) {
  const [address, setAddress] = useState({
    ...EMPTY_ADDRESS,
    countryCode: 'CA',
  })
  const saving = useRef(false)
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { input } = useOrgScope()
  const scope = { ...input, clientId }
  const key = trpc.clients.properties.list.queryKey(scope)
  const create = useMutation(
    trpc.clients.properties.create.mutationOptions({
      onMutate: () => queryClient.cancelQueries({ queryKey: key }),
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: key })
      },
      onSuccess: (property) => {
        queryClient.setQueryData(key, (old) =>
          old?.some((item) => item.id === property.id)
            ? old
            : [...(old ?? []), property],
        )
        void queryClient.invalidateQueries(
          trpc.properties.list.queryFilter(input),
        )
        void queryClient.invalidateQueries(trpc.serviceAreas.pathFilter())
      },
    }),
  )

  return (
    <form
      aria-label="Add service address"
      className="grid gap-3 rounded-lg border border-(--line) p-3"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!addressComplete(address) || saving.current) return
        saving.current = true
        try {
          const property = await create.mutateAsync({
            ...scope,
            ...toAddressInput(address),
          })
          onSaved(property.id)
        } catch {
          // The inline error leaves the address available for retry.
        } finally {
          saving.current = false
        }
      }}
    >
      <AddressFields
        idPrefix="job-address"
        value={address}
        onChange={setAddress}
        touched={false}
      />
      {create.error && (
        <p role="alert">Couldn’t add the address. {create.error.message}</p>
      )}
      <div className="flex justify-end gap-2">
        <Btn variant="ghost" disabled={create.isPending} onClick={onCancel}>
          Cancel
        </Btn>
        <Btn
          type="submit"
          disabled={create.isPending || !addressComplete(address)}
        >
          Save address
        </Btn>
      </div>
    </form>
  )
}
