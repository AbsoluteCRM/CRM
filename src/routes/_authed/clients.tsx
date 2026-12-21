import { useRole } from '#/integrations/organization/use-role'
import { useMemo, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  Building2,
  CalendarClock,
  Crosshair,
  CalendarPlus,
  CheckCircle2,
  DollarSign,
  Home,
  Mail,
  MapPin,
  MessageSquareDiff,
  Pencil,
  Phone,
  Plus,
  Receipt,
  StickyNote,
  UserPlus,
} from 'lucide-react'

import PageShell from '#/components/crm/PageShell'
import AddressFields, {
  addressBlank,
  addressComplete,
  toClientAddress,
} from '#/components/clients/AddressFields'
import ClientAddressModal from '#/components/clients/ClientAddressModal'
import PinLocationModal from '#/components/clients/PinLocationModal'
import { EMPTY_ADDRESS } from '#/components/portal/AddressAutocomplete'
import {
  Alert,
  Avatar,
  Badge,
  Btn,
  ShowMore,
  btnClass,
  Card,
  Drawer,
  EmptyState,
  Field,
  FilterChip,
  Modal,
  SearchInput,
  SelectInput,
  StatusBadge,
  Tabs,
  TextArea,
  TextInput,
} from '#/components/crm/ui'
import { toast } from '#/lib/toast'
import {
  saveInlineEdit,
  saveThenNotify,
} from '#/integrations/clients/inline-save'
import { fmtDate, fmtPhone, fmtTime, money } from '#/components/crm/format'
import {
  clientAddressLines,
  useClientHistory,
  useClientProperties,
  useClientMutations,
  useClientSummaries,
  useClients,
  usePropertyLocation,
  useRecordPayment,
} from '#/integrations/clients/clients'
import { cn } from '#/lib/utils'
import type {
  ClientHistory,
  ClientInvoice,
  ClientProperty,
  ClientRow,
  ClientVisit,
} from '#/integrations/clients/clients'

type ClientKind = ClientRow['kind']
type ClientStatus = ClientRow['status']
type PaymentMethod = 'card' | 'etransfer' | 'cheque' | 'cash'

export const Route = createFileRoute('/_authed/clients')({
  validateSearch: (search: Record<string, unknown>): { id?: string } => ({
    id: typeof search.id === 'string' ? search.id : undefined,
  }),
  component: ClientsPage,
})

const HISTORY_PAGE = 40

type StatusFilter = 'all' | ClientStatus
type KindFilter = 'all' | ClientKind
type Sort = 'name' | 'ltv' | 'recent'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * One chip for a client's open invoices, most urgent first: overdue, then
 * partly paid, then sent and unpaid. Null when nothing is owed.
 */
function billingChip(
  m: { overdue: number; partiallyPaid: number; sent: number } | undefined,
) {
  if (!m) return null
  if (m.overdue > 0)
    return {
      label: 'Overdue',
      tone: 'danger' as const,
      hint: `${plural(m.overdue, 'overdue invoice')}`,
    }
  if (m.partiallyPaid > 0)
    return {
      label: 'Partially paid',
      tone: 'sun' as const,
      hint: `${plural(m.partiallyPaid, 'invoice')} partly paid`,
    }
  if (m.sent > 0)
    return {
      label: 'Sent',
      tone: 'sky' as const,
      hint: `${plural(m.sent, 'invoice')} sent, not yet paid`,
    }
  return null
}

const KIND_LABEL: Record<ClientKind, string> = {
  individual: 'Residential',
  company: 'Commercial',
}

function ClientsPage() {
  const access = useRole()
  const { id } = Route.useSearch()
  const navigate = useNavigate()
  const clients = useClients()
  const { createClient, updateClient, creating } = useClientMutations()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [kind, setKind] = useState<KindFilter>('all')
  const [sort, setSort] = useState<Sort>('name')
  const [adding, setAdding] = useState(false)
  // Everyone who sees the list sees billing chips; amounts stay revenue-only.
  const summaries = useClientSummaries()
  const clientMoney: Partial<NonNullable<typeof summaries.data>> =
    summaries.data ?? {}

  const clientRows = clients.data ?? []
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return clientRows
      .map((c) => ({
        client: c,
        address: clientAddressLines(c),
        ltv: clientMoney[c.id]?.lifetimeCents ?? 0,
        billing: billingChip(clientMoney[c.id]),
      }))
      .filter(({ client }) => {
        if (status !== 'all' && client.status !== status) return false
        if (kind !== 'all' && client.kind !== kind) return false
        if (!needle) return true
        const addresses = [
          client.billing_address_line1,
          client.billing_city,
          client.billing_postal_code,
          client.billing_postal_code?.replace(/\s/g, ''),
        ].join(' ')
        return `${client.display_name} ${(client.phone ?? '').replace(/\D/g, '')} ${client.phone ?? ''} ${client.email ?? ''} ${addresses}`
          .toLowerCase()
          .includes(needle)
      })
      .sort((a, b) =>
        sort === 'ltv'
          ? b.ltv - a.ltv
          : sort === 'recent'
            ? b.client.created_at.localeCompare(a.client.created_at)
            : a.client.display_name.localeCompare(b.client.display_name),
      )
  }, [clientRows, clientMoney, q, status, kind, sort])

  const counts = {
    all: clientRows.length,
    active: clientRows.filter((c) => c.status === 'active').length,
    inactive: clientRows.filter((c) => c.status === 'inactive').length,
    lead: clientRows.filter((c) => c.status === 'lead').length,
  }
  const commercial = clientRows.filter((c) => c.kind === 'company').length
  const listed = clientRows
    .map((c) => clientMoney[c.id])
    .filter((m) => m !== undefined)
  const totalLtv = listed.reduce((s, m) => s + m.lifetimeCents, 0)
  const outstanding = listed.reduce((s, m) => s + m.balanceCents, 0)
  const overdue = listed.reduce((s, m) => s + m.overdue, 0)
  const selectedClient = clientRows.find((c) => c.id === id)

  return (
    <PageShell
      kicker="Customer management"
      title="Clients"
      subtitle="Homeowners and commercial properties, with service history, invoices, and notes in one place."
      allowed={access.can('manageClients')}
      section="Clients"
      actions={
        <Btn icon={UserPlus} onClick={() => setAdding(true)}>
          Add client
        </Btn>
      }
    >
      {clients.isError ? (
        <Alert
          tone="danger"
          title="Couldn't load clients"
          action={
            <Btn variant="outline" onClick={() => void clients.refetch()}>
              Try again
            </Btn>
          }
        >
          Please try again.
        </Alert>
      ) : clients.isPending ? (
        <p className="py-20 text-center text-sm text-(--ink-3)" role="status">
          Loading clients…
        </p>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                label: 'Active clients',
                value: String(counts.active),
                sub: `${counts.lead} leads · ${counts.inactive} inactive`,
              },
              {
                label: 'Commercial accounts',
                value: String(commercial),
                sub: `${clientRows.length - commercial} residential`,
              },
              {
                label: 'Lifetime value',
                value: access.can('viewRevenue') ? money(totalLtv) : '—',
                sub: 'Collected payments, all clients',
              },
              {
                label: 'Outstanding',
                value: access.can('viewRevenue') ? money(outstanding) : '—',
                sub: `${overdue} invoice${overdue === 1 ? '' : 's'} overdue`,
              },
            ].map((k) => (
              <Card key={k.label} className="p-4">
                <p className="text-xs font-semibold text-(--ink-3)">
                  {k.label}
                </p>
                <p className="crm-display mt-1 text-2xl font-semibold">
                  {k.value}
                </p>
                <p className="mt-0.5 text-xs text-(--ink-3)">{k.sub}</p>
              </Card>
            ))}
          </div>

          <Card>
            {/* Same two rows at every width: search and sort on top, filters
                below (scrolling sideways when the screen is narrow). */}
            <div className="flex flex-col gap-3 border-b border-(--line) p-4">
              <div className="flex items-center gap-3">
                <SearchInput
                  value={q}
                  onChange={setQ}
                  placeholder="Search clients"
                  className="min-w-0 flex-1 sm:max-w-64"
                />
                <SelectInput
                  value={sort}
                  onChange={(e) => setSort(e.target.value as Sort)}
                  className="ml-auto w-36 shrink-0 sm:w-44"
                  aria-label="Sort clients"
                >
                  <option value="name">Sort: Name</option>
                  <option value="ltv">Sort: Lifetime value</option>
                  <option value="recent">Sort: Newest</option>
                </SelectInput>
              </div>
              <div className="crm-scroll -mx-4 -my-1 flex items-center gap-3 overflow-x-auto px-4 py-1 whitespace-nowrap">
                <div className="flex shrink-0 gap-2">
                  {(['all', 'active', 'inactive', 'lead'] as const).map((s) => (
                    <FilterChip
                      key={s}
                      active={status === s}
                      onClick={() => setStatus(s)}
                    >
                      {s === 'all'
                        ? 'All'
                        : s === 'lead'
                          ? 'Leads'
                          : s[0].toUpperCase() + s.slice(1)}{' '}
                      <span className="opacity-60">{counts[s]}</span>
                    </FilterChip>
                  ))}
                </div>
                <span aria-hidden className="h-6 w-px shrink-0 bg-(--line)" />
                <div className="flex shrink-0 gap-2">
                  {(['all', 'individual', 'company'] as const).map((k) => (
                    <FilterChip
                      key={k}
                      active={kind === k}
                      onClick={() => setKind(k)}
                    >
                      {k === 'all' ? 'All types' : KIND_LABEL[k]}
                    </FilterChip>
                  ))}
                </div>
              </div>
            </div>

            <div className="crm-scroll overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
                    <th className="px-5 py-3">Name</th>
                    <th className="px-3 py-3">Phone</th>
                    <th className="px-3 py-3">Email</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Lifetime value</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ client, address, ltv, billing }) => (
                    <tr
                      key={client.id}
                      onClick={() =>
                        navigate({ to: '/clients', search: { id: client.id } })
                      }
                      className="cursor-pointer border-t border-(--line) transition-colors hover:bg-(--cream)"
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar
                            name={client.display_name}
                            color={
                              client.kind === 'company'
                                ? 'var(--sky-100)'
                                : 'var(--lime-200)'
                            }
                            size={34}
                          />
                          <div className="min-w-0">
                            <p className="truncate font-bold">
                              {client.display_name}
                            </p>
                            <p className="truncate text-xs text-(--ink-3)">
                              {address ? (
                                [
                                  client.billing_address_line1,
                                  client.billing_postal_code,
                                ]
                                  .filter(Boolean)
                                  .join(', ')
                              ) : (
                                <span className="italic">No address</span>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-(--ink-2)">
                        {client.phone ? fmtPhone(client.phone) : ''}
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-3 text-(--ink-2)">
                        {client.email ?? ''}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-(--ink-2)">
                        <span className="flex items-center gap-1.5">
                          {client.kind === 'company' ? (
                            <Building2 className="size-3.5 text-(--ink-3)" />
                          ) : (
                            <Home className="size-3.5 text-(--ink-3)" />
                          )}
                          {KIND_LABEL[client.kind]}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={client.status} />
                          {billing && (
                            <span title={billing.hint}>
                              <Badge tone={billing.tone} dot>
                                {billing.label}
                              </Badge>
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right font-semibold">
                        {access.can('viewRevenue') ? money(ltv) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && (
                <EmptyState
                  title={
                    clientRows.length ? 'No clients match' : 'No clients yet'
                  }
                  body={
                    clientRows.length
                      ? 'Try a different search or filter.'
                      : 'Add your first client, or convert one from a request.'
                  }
                  action={
                    !clientRows.length && (
                      <Btn icon={UserPlus} onClick={() => setAdding(true)}>
                        Add client
                      </Btn>
                    )
                  }
                />
              )}
            </div>
          </Card>
        </>
      )}

      {adding && (
        <AddClientModal
          onClose={() => setAdding(false)}
          onCreated={(cid) => navigate({ to: '/clients', search: { id: cid } })}
          createClient={createClient}
          creating={creating}
        />
      )}
      {id && selectedClient && (
        <ClientProfile
          client={selectedClient}
          updateClient={updateClient}
          onClose={() => navigate({ to: '/clients', search: {} })}
        />
      )}
    </PageShell>
  )
}

// ---------------------------------------------------------------------------
// Add client
// ---------------------------------------------------------------------------

function AddClientModal({
  onClose,
  onCreated,
  createClient,
  creating,
}: {
  onClose: () => void
  onCreated: (id: string) => void
  createClient: ReturnType<typeof useClientMutations>['createClient']
  creating: boolean
}) {
  const [form, setForm] = useState({
    display_name: '',
    kind: 'individual' as ClientKind,
    email: '',
    phone: '',
  })
  const set =
    (k: keyof typeof form) =>
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm((f) => ({ ...f, [k]: e.target.value }))
  const [address, setAddress] = useState({
    ...EMPTY_ADDRESS,
    countryCode: 'CA',
  })
  const [touched, setTouched] = useState(false)
  // The address is optional, but a started one needs a street and city.
  const hasAddress = !addressBlank(address)
  const addressOk = !hasAddress || addressComplete(address)
  const valid = form.display_name.trim().length > 0 && addressOk
  const busy = creating

  const submit = async () => {
    setTouched(true)
    if (!valid || busy) return
    let client
    try {
      client = await createClient({
        display_name: form.display_name.trim(),
        kind: form.kind,
        email: form.email.trim() || undefined,
        phone: form.phone.trim() ? fmtPhone(form.phone) : undefined,
        ...(hasAddress && { address: toClientAddress(address) }),
      })
    } catch {
      // The mutation's onError already toasted; keep the modal open to retry.
      return
    }
    toast(`${client.display_name} added`)
    onClose()
    onCreated(client.id)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add a client"
      subtitle="Contact details for the client you’ll be servicing."
      width={620}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn icon={UserPlus} disabled={busy} onClick={() => void submit()}>
            Add client
          </Btn>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2">
          <TextInput
            value={form.display_name}
            onChange={set('display_name')}
            placeholder="Jane Smith or Acme Property Group"
            autoFocus
            {...(touched &&
              form.display_name.trim() === '' && { 'aria-invalid': true })}
          />
        </Field>
        <Field label="Type">
          <SelectInput value={form.kind} onChange={set('kind')}>
            <option value="individual">Residential</option>
            <option value="company">Commercial</option>
          </SelectInput>
        </Field>
        <Field label="Phone">
          <TextInput
            type="tel"
            value={form.phone}
            onChange={set('phone')}
            onBlur={() =>
              setForm((f) => ({
                ...f,
                phone: f.phone ? fmtPhone(f.phone) : '',
              }))
            }
            placeholder="(403) 555-0100"
          />
        </Field>
        <Field label="Email" className="sm:col-span-2">
          <TextInput
            type="email"
            value={form.email}
            onChange={set('email')}
            placeholder="name@example.com"
          />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-3 text-sm font-bold">
            Service address{' '}
            <span className="font-normal text-(--ink-3)">(optional)</span>
          </legend>
          <AddressFields
            idPrefix="new-client"
            value={address}
            onChange={setAddress}
            touched={touched && hasAddress}
          />
        </fieldset>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Client profile
// ---------------------------------------------------------------------------

type ProfileTab =
  'overview' | 'history' | 'scheduled' | 'invoices' | 'notes' | 'timeline'

function ClientProfile({
  client,
  updateClient,
  onClose,
}: {
  client: ClientRow
  updateClient: ReturnType<typeof useClientMutations>['updateClient']
  onClose: () => void
}) {
  const access = useRole()
  const { saveClient } = useClientMutations()
  const [tab, setTab] = useState<ProfileTab>('overview')
  const history = useClientHistory(client.id)
  const h = history.data
  const revenue = access.can('viewRevenue')

  return (
    <Drawer
      open
      onClose={onClose}
      width={760}
      title={client.display_name}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge status={client.status} />
          <Badge tone={client.kind === 'company' ? 'sky' : 'lime'}>
            {KIND_LABEL[client.kind]}
          </Badge>
          <span>
            Client since{' '}
            {fmtDate(client.created_at.slice(0, 10), {
              month: 'short',
              year: 'numeric',
            })}
          </span>
        </span>
      }
      header={
        <>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-(--lime-100) px-4 py-3">
              <p className="text-xs font-semibold text-(--ink-3)">
                Lifetime value
              </p>
              <p className="crm-display text-xl font-semibold">
                {revenue && h ? money(h.lifetimeCents) : '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-(--cream) px-4 py-3">
              <p className="text-xs font-semibold text-(--ink-3)">
                Balance due
              </p>
              <p
                className={cn(
                  'crm-display text-xl font-semibold',
                  revenue && h && h.balanceCents > 0 && 'text-(--clay)',
                )}
              >
                {revenue && h ? money(h.balanceCents) : '—'}
              </p>
            </div>
            <div className="rounded-2xl bg-(--cream) px-4 py-3">
              <p className="text-xs font-semibold text-(--ink-3)">
                Jobs completed
              </p>
              <p className="crm-display text-xl font-semibold">
                {h ? h.completed.length : '—'}
              </p>
            </div>
          </div>
          <Tabs
            className="mt-4 -mb-4"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'overview', label: 'Overview' },
              {
                value: 'history',
                label: 'Service history',
                count: h?.completed.length,
              },
              {
                value: 'scheduled',
                label: 'Scheduled',
                count: h?.upcoming.length,
              },
              {
                value: 'invoices',
                label: 'Invoices',
                count: h?.invoices.length,
              },
              { value: 'notes', label: 'Notes' },
              { value: 'timeline', label: 'Timeline' },
            ]}
          />
        </>
      }
      footer={
        <SelectInput
          value={client.status}
          onChange={(e) => {
            const status = e.target.value as ClientStatus
            void saveThenNotify(
              () => saveClient(client.id, { status }),
              () => toast(`Marked ${status}`, 'info'),
            )
          }}
          className="w-40"
          aria-label="Client status"
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="lead">Lead</option>
        </SelectInput>
      }
    >
      {tab === 'overview' && (
        <OverviewTab client={client} saveClient={saveClient} />
      )}
      {tab === 'notes' && (
        <NotesTab client={client} updateClient={updateClient} />
      )}
      {tab !== 'overview' &&
        tab !== 'notes' &&
        (history.isError ? (
          <Alert
            tone="danger"
            title="Couldn't load this client's history"
            action={
              <Btn variant="outline" onClick={() => void history.refetch()}>
                Try again
              </Btn>
            }
          >
            Please try again.
          </Alert>
        ) : !h ? (
          <p className="py-10 text-center text-sm text-(--ink-3)" role="status">
            Loading…
          </p>
        ) : tab === 'history' ? (
          <JobList
            visits={h.completed}
            empty="No completed jobs yet."
            showNotes
          />
        ) : tab === 'scheduled' ? (
          <JobList visits={h.upcoming} empty="Nothing scheduled." />
        ) : tab === 'invoices' ? (
          <InvoicesTab invoices={h.invoices} />
        ) : (
          <TimelineTab client={client} history={h} />
        ))}
    </Drawer>
  )
}

function InlineEdit({
  value,
  onSave,
  label,
  type = 'text',
  multiline,
  placeholder,
}: {
  value: string
  onSave: (v: string) => void | Promise<unknown>
  label: string
  type?: string
  multiline?: boolean
  placeholder?: string
}) {
  // Keyed on the server value so the input follows it; a rejected save puts
  // the server value back.
  const save = (el: HTMLInputElement | HTMLTextAreaElement) =>
    saveInlineEdit(el, value, onSave)
  return multiline ? (
    <TextArea
      key={value}
      aria-label={label}
      defaultValue={value}
      placeholder={placeholder}
      onBlur={(e) => save(e.target)}
      className="min-h-16"
    />
  ) : (
    <TextInput
      key={value}
      aria-label={label}
      type={type}
      defaultValue={value}
      placeholder={placeholder}
      onBlur={(e) => save(e.target)}
    />
  )
}

function OverviewTab({
  client,
  saveClient,
}: {
  client: ClientRow
  saveClient: ReturnType<typeof useClientMutations>['saveClient']
}) {
  // The hook's onError shows the warning, so a rejection only skips "Saved".
  const save = (patch: Parameters<typeof saveClient>[1]) =>
    saveThenNotify(
      () => saveClient(client.id, patch),
      () => toast('Saved', 'info'),
    )
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <p className="mb-4 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
          Contact information
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <InlineEdit
              label="Name"
              value={client.display_name}
              onSave={(v) => save({ display_name: v })}
            />
          </Field>
          <Field label="Type">
            <SelectInput
              value={client.kind}
              onChange={(e) => {
                const nextKind = e.target.value as ClientKind
                save({
                  kind: nextKind,
                  // D1: auto-supply company_name so the DB's non-empty-for-company check never trips from this page.
                  ...(nextKind === 'company' && {
                    company_name: client.display_name,
                  }),
                })
              }}
            >
              <option value="individual">Residential</option>
              <option value="company">Commercial</option>
            </SelectInput>
          </Field>
          <Field label="Phone">
            <InlineEdit
              key={client.phone ?? ''}
              label="Phone"
              type="tel"
              value={client.phone ?? ''}
              placeholder="(403) 555-0100"
              onSave={(v) => save({ phone: v.trim() ? fmtPhone(v) : '' })}
            />
          </Field>
          <Field label="Email">
            <InlineEdit
              label="Email"
              type="email"
              value={client.email ?? ''}
              onSave={(v) => save({ email: v })}
            />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={`tel:${client.phone ?? ''}`}
            className={btnClass('outline', 'sm')}
          >
            <Phone className="size-3.5" /> Call
          </a>
          <a
            href={`mailto:${client.email ?? ''}`}
            className={btnClass('outline', 'sm')}
          >
            <Mail className="size-3.5" /> Email
          </a>
        </div>
      </Card>

      <AddressCard client={client} />
      <PropertiesCard clientId={client.id} />
    </div>
  )
}

/** The client's address, saved in the clients.billing_* columns. */
function AddressCard({ client }: { client: ClientRow }) {
  const { saveClient, saving } = useClientMutations()
  const [editing, setEditing] = useState(false)
  const lines = clientAddressLines(client)

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-xs font-bold tracking-wider text-(--ink-3) uppercase">
          Address
        </p>
        {lines && (
          <Btn
            variant="ghost"
            size="sm"
            icon={Pencil}
            onClick={() => setEditing(true)}
          >
            Edit
          </Btn>
        )}
      </div>
      {lines ? (
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-(--sage) text-(--leaf-700)">
            <Home className="size-4" />
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-(--ink)">{lines.street}</p>
            <p className="text-(--ink-2)">
              {lines.place}
              {client.billing_country &&
                client.billing_country !== 'CA' &&
                ` · ${client.billing_country}`}
            </p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                `${lines.street}, ${lines.place}`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold"
            >
              <MapPin className="size-3" /> Open in Maps
            </a>
          </div>
        </div>
      ) : (
        <EmptyState
          icon={MapPin}
          title="No address yet"
          body="Add the client’s address so crews know where to go."
          action={
            <Btn icon={Plus} onClick={() => setEditing(true)}>
              Add address
            </Btn>
          }
        />
      )}
      {editing && (
        <ClientAddressModal
          client={client}
          saving={saving}
          onClose={() => setEditing(false)}
          onSave={async (address) => {
            await saveClient(client.id, { address })
            toast(address ? 'Address saved' : 'Address removed', 'info')
          }}
        />
      )}
    </Card>
  )
}

const LOCATION_BADGE: Record<
  ClientProperty['location_status'],
  { label: string; tone: 'success' | 'sun' | 'danger' }
> = {
  ok: { label: 'On the map', tone: 'success' },
  low_confidence: { label: 'Approximate', tone: 'sun' },
  missing: { label: 'No location', tone: 'danger' },
}

/**
 * The places work is done for this client. Each needs a point on the map to
 * be matched to a service area: geocode the address, or drop a pin.
 */
function PropertiesCard({ clientId }: { clientId: string }) {
  const properties = useClientProperties(clientId)
  const { locate, locating, pin, pinning } = usePropertyLocation()
  const [pinFor, setPinFor] = useState<ClientProperty | null>(null)
  const rows = properties.data ?? []
  const line = (p: ClientProperty) =>
    [p.address_line1, p.address_line2, p.city].filter(Boolean).join(', ')

  return (
    <Card className="p-5">
      <p className="mb-1 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
        Properties
      </p>
      <p className="mb-4 text-xs text-(--ink-3)">
        A property needs a spot on the map to be matched to a service area.
      </p>
      {properties.isError ? (
        <p role="alert" className="text-sm text-(--clay)">
          Couldn’t load the properties.
        </p>
      ) : properties.isPending ? (
        <p role="status" className="text-sm text-(--ink-3)">
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-(--ink-3)">No properties yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => {
            const badge = LOCATION_BADGE[p.location_status]
            return (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-(--line) bg-(--paper) px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {p.name ? `${p.name} · ` : ''}
                    {line(p)}
                  </p>
                  <p className="mt-1">
                    <Badge tone={badge.tone} dot>
                      {badge.label}
                    </Badge>
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Btn
                    variant="ghost"
                    size="sm"
                    icon={Crosshair}
                    disabled={locating === p.id}
                    onClick={() =>
                      void locate(p.id).then(
                        (ok) => ok && toast('Found it on the map', 'info'),
                      )
                    }
                  >
                    {locating === p.id ? 'Finding…' : 'Find location'}
                  </Btn>
                  <Btn
                    variant="ghost"
                    size="sm"
                    icon={MapPin}
                    onClick={() => setPinFor(p)}
                  >
                    Drop a pin
                  </Btn>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {pinFor && (
        <PinLocationModal
          address={line(pinFor)}
          initial={
            pinFor.latitude !== null && pinFor.longitude !== null
              ? { lon: pinFor.longitude, lat: pinFor.latitude }
              : null
          }
          saving={pinning}
          onClose={() => setPinFor(null)}
          onSave={(pt) =>
            pin(pinFor.id, pt.lon, pt.lat).then((ok) => {
              if (ok) toast('Pin saved', 'info')
              return ok
            })
          }
        />
      )}
    </Card>
  )
}

function JobList({
  visits,
  empty,
  showNotes,
}: {
  visits: Array<ClientVisit>
  empty: string
  showNotes?: boolean
}) {
  const access = useRole()
  const [limit, setLimit] = useState(HISTORY_PAGE)
  if (!visits.length) return <EmptyState icon={CalendarClock} title={empty} />
  return (
    <>
      <ul className="space-y-2">
        {visits.slice(0, limit).map((v) => (
          <li
            key={v.id}
            className="flex items-center gap-4 rounded-2xl border border-(--line) bg-(--paper) px-4 py-3"
          >
            <div className="w-14 shrink-0 text-center">
              <p className="text-[11px] font-semibold text-(--ink-3) uppercase">
                {fmtDate(v.date, { month: 'short' })}
              </p>
              <p className="crm-display text-2xl leading-none font-semibold">
                {fmtDate(v.date, { day: 'numeric' })}
              </p>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{v.title}</p>
              <p className="truncate text-xs text-(--ink-3)">
                {[
                  v.jobNumber,
                  v.start && fmtTime(v.start),
                  v.crew ?? 'Unassigned',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {showNotes && v.notes && (
                <p className="mt-1 truncate text-xs text-(--ink-2)">
                  “{v.notes}”
                </p>
              )}
            </div>
            <div className="text-right">
              <StatusBadge status={v.status} />
              {access.can('viewRevenue') && (
                <p className="mt-1 text-xs font-semibold text-(--ink-2)">
                  {money(v.priceCents)}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(limit, visits.length)}
        total={visits.length}
        onMore={() => setLimit((n) => n + HISTORY_PAGE)}
      />
    </>
  )
}

function InvoicesTab({ invoices }: { invoices: Array<ClientInvoice> }) {
  const access = useRole()
  const [paying, setPaying] = useState<ClientInvoice | null>(null)
  if (!invoices.length)
    return (
      <EmptyState
        icon={Receipt}
        title="No invoices yet"
        body="Invoices are created when jobs are completed."
      />
    )
  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-(--line) bg-(--paper)">
        <table className="w-full text-left text-sm">
          <thead className="bg-(--cream) text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
            <tr>
              <th className="px-4 py-2.5">Invoice</th>
              <th className="px-3 py-2.5">Issued</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Total</th>
              <th className="px-4 py-2.5 text-right">Balance</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.id} className="border-t border-(--line)">
                <td className="px-4 py-2.5 font-semibold">{inv.number}</td>
                <td className="px-3 py-2.5 text-(--ink-2)">
                  {inv.issueDate
                    ? fmtDate(inv.issueDate, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })
                    : '—'}
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge status={inv.overdue ? 'overdue' : inv.status} />
                </td>
                <td className="px-3 py-2.5 text-right">
                  {access.can('viewRevenue') ? money(inv.totalCents) : '—'}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {inv.status === 'void' ? (
                    <span className="text-(--ink-3)">Void</span>
                  ) : inv.balanceCents > 0 ? (
                    access.can('viewRevenue') ? (
                      <Btn
                        size="sm"
                        variant="subtle"
                        icon={DollarSign}
                        onClick={() => setPaying(inv)}
                      >
                        {money(inv.balanceCents)}
                      </Btn>
                    ) : (
                      <span className="text-(--ink-2)">Due</span>
                    )
                  ) : (
                    <span className="inline-flex items-center gap-1 text-(--leaf-600)">
                      <CheckCircle2 className="size-3.5" /> Paid
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {paying && (
        <PaymentModal invoice={paying} onClose={() => setPaying(null)} />
      )}
    </>
  )
}

function PaymentModal({
  invoice,
  onClose,
}: {
  invoice: ClientInvoice
  onClose: () => void
}) {
  const balance = invoice.balanceCents
  const { recordPayment, recording } = useRecordPayment()
  const [amount, setAmount] = useState((balance / 100).toFixed(2))
  const [method, setMethod] = useState<PaymentMethod>('etransfer')
  const cents = Math.round(Number(amount) * 100)
  return (
    <Modal
      open
      onClose={onClose}
      width={440}
      title={`Record payment · ${invoice.number}`}
      subtitle={`Balance ${money(balance, true)}`}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            icon={CheckCircle2}
            disabled={!(cents > 0 && cents <= balance) || recording}
            onClick={() => {
              void recordPayment(invoice.id, cents, method).then((ok) => {
                if (!ok) return
                toast(`Payment of ${money(cents, true)} recorded`)
                onClose()
              })
            }}
          >
            {recording ? 'Recording…' : 'Record payment'}
          </Btn>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Amount">
          <TextInput
            type="number"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Method">
          <SelectInput
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            <option value="etransfer">e-Transfer</option>
            <option value="card">Card</option>
            <option value="cheque">Cheque</option>
            <option value="cash">Cash</option>
          </SelectInput>
        </Field>
      </div>
    </Modal>
  )
}

function NotesTab({
  client,
  updateClient,
}: {
  client: ClientRow
  updateClient: ReturnType<typeof useClientMutations>['updateClient']
}) {
  const notes = client.notes ?? ''
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <InlineEdit
          label="Notes"
          multiline
          value={notes}
          placeholder="Add a note about this client…"
          onSave={(v) => updateClient(client.id, { notes: v })}
        />
      </Card>
      {notes === '' && <EmptyState icon={StickyNote} title="No notes yet" />}
    </div>
  )
}

function TimelineTab({
  client,
  history,
}: {
  client: ClientRow
  history: ClientHistory
}) {
  const [limit, setLimit] = useState(HISTORY_PAGE)
  type Ev = {
    at: string
    icon: typeof Receipt
    title: string
    sub?: string | null
    tone: string
  }
  const events: Array<Ev> = [
    {
      at: client.created_at,
      icon: UserPlus,
      title: 'Became a client',
      tone: 'var(--lime-200)',
    },
    ...history.requests.map((r) => ({
      at: r.submittedAt,
      icon: MessageSquareDiff,
      title: `Requested ${r.services.join(', ')}`,
      sub: r.notes,
      tone: 'var(--violet-100)',
    })),
    ...[...history.completed, ...history.upcoming].map((v) => ({
      at: `${v.date}T${v.start ?? '00:00'}:00`,
      icon: v.status === 'completed' ? CheckCircle2 : CalendarPlus,
      title: `${v.status === 'completed' ? 'Job completed' : 'Service booked'}: ${v.title}`,
      sub: [v.jobNumber, v.crew ?? 'Unassigned'].filter(Boolean).join(' · '),
      tone: v.status === 'completed' ? '#dcf0e2' : 'var(--sky-100)',
    })),
    ...history.payments.map((p) => ({
      at: p.receivedAt,
      icon: DollarSign,
      title: `Payment received · ${p.invoiceNumber}`,
      sub: money(p.amountCents),
      tone: 'var(--lime-100)',
    })),
  ].sort((a, b) => b.at.localeCompare(a.at))

  return (
    <>
      <ol className="relative ml-4 border-l-2 border-(--line) pl-6">
        {events.slice(0, limit).map((e, i) => (
          <li key={i} className="relative pb-5">
            <span
              className="absolute top-0 -left-[39px] flex size-7 items-center justify-center rounded-full border-2 border-(--cream) text-(--leaf-800)"
              style={{ background: e.tone }}
            >
              <e.icon className="size-3.5" />
            </span>
            <p className="text-sm font-semibold">{e.title}</p>
            {e.sub && (
              <p className="mt-0.5 line-clamp-2 text-xs text-(--ink-2)">
                {e.sub}
              </p>
            )}
            <p className="mt-0.5 text-[11px] text-(--ink-3)">
              {fmtDate(e.at.slice(0, 10), {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </p>
          </li>
        ))}
      </ol>
      <ShowMore
        shown={Math.min(limit, events.length)}
        total={events.length}
        onMore={() => setLimit((n) => n + HISTORY_PAGE)}
      />
    </>
  )
}
