// A fake of `#/lib/supabase/server` for procedure tests. Wire it up with
//   vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))
// and configure `fake` in beforeEach (after `fake.reset()`).
//
// Every chain call is recorded in `fake.calls` as [`${table}.${method}`, ...args]
// and every RPC as ['rpc', name, args]. An awaited query takes the next result
// queued for its table in `fake.results`, else `fake.result`; single() and
// maybeSingle() unwrap an array to its first row. organization_members
// lookups answer from `fake.memberships` using the organization_id filter.
// A table with rows in `fake.tables` answers from those instead, applying the
// query's gt, first order and limit, and silently cutting to `fake.maxRows`.

export type FakeError = { message: string; code?: string }
export type FakeResult = { data: unknown; error: FakeError | null }
export type FakeCall = [string, ...Array<unknown>]

export const ORG = '0198f0a0-0000-7000-8000-000000000001'

type FakeRow = Record<string, unknown>

const CHAIN = [
  'select',
  'eq',
  'neq',
  'in',
  'is',
  'not',
  'or',
  'gte',
  'lte',
  'gt',
  'order',
  'range',
  'limit',
  'insert',
  'update',
  'upsert',
  'delete',
] as const

type State = {
  user: { id: string } | null
  // Active memberships of the signed-in user: organization id → role.
  memberships: Record<string, string>
  result: FakeResult
  results: Partial<Record<string, Array<FakeResult>>>
  rpc: FakeResult
  calls: Array<FakeCall>
  tables: Partial<Record<string, Array<FakeRow>>>
  // The Data API's `max_rows`.
  maxRows: number
}

const initial = (): State => ({
  user: { id: 'u1' },
  memberships: { [ORG]: 'admin' },
  result: { data: [], error: null },
  results: {},
  rpc: { data: null, error: null },
  calls: [],
  tables: {},
  maxRows: 1000,
})

export const fake = {
  ...initial(),
  reset() {
    Object.assign(fake, initial())
  },
  // Make the user a member of `org` with `role` only, or of nothing for null.
  setRole(role: string | null, org: string = ORG) {
    fake.memberships = role ? { [org]: role } : {}
  },
  // Recorded calls with this key, e.g. 'clients.insert' or 'rpc'.
  callsTo(key: string) {
    return fake.calls.filter(([k]) => k === key)
  },
  called(key: string) {
    return fake.calls.some(([k]) => k === key)
  },
}

function chain(table: string) {
  const filters: Record<string, unknown> = {}
  const q: Record<string, unknown> = {}
  const own: Array<FakeCall> = []
  for (const method of CHAIN) {
    q[method] = (...args: Array<unknown>) => {
      fake.calls.push([`${table}.${method}`, ...args])
      own.push([method, ...args])
      if (method === 'eq') filters[String(args[0])] = args[1]
      return q
    }
  }
  const argsOf = (method: string) => own.find(([m]) => m === method)?.slice(1)
  // Applied to fixed results too, so a paged read of one comes to an end.
  const past = (rows: Array<FakeRow>) => {
    const after = argsOf('gt')
    return after
      ? rows.filter((row) => String(row[String(after[0])]) > String(after[1]))
      : [...rows]
  }
  const read = (rows: Array<FakeRow>): FakeResult => {
    const kept = past(rows)
    const column = argsOf('order')?.[0]
    if (column !== undefined)
      kept.sort((a, b) =>
        String(a[String(column)]).localeCompare(String(b[String(column)])),
      )
    const limit = Number(argsOf('limit')?.[0] ?? fake.maxRows)
    return { data: kept.slice(0, Math.min(limit, fake.maxRows)), error: null }
  }
  const next = (): Promise<FakeResult> => {
    const rows = fake.tables[table]
    if (rows) return Promise.resolve(read(rows))
    const result = fake.results[table]?.shift() ?? fake.result
    return Promise.resolve(
      Array.isArray(result.data)
        ? { ...result, data: past(result.data as Array<FakeRow>) }
        : result,
    )
  }
  const one = (): Promise<FakeResult> => {
    if (table === 'organization_members') {
      const org = String(filters.organization_id)
      const role = fake.memberships[org]
      return Promise.resolve({
        data: role
          ? { id: 'm1', organization_id: org, role, status: 'active' }
          : null,
        error: null,
      })
    }
    return next().then((r) => ({
      ...r,
      data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
    }))
  }
  q.single = one
  q.maybeSingle = one
  q.then = (
    resolve: (value: FakeResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => next().then(resolve, reject)
  return q
}

export function createSupabaseServerClient() {
  return {
    auth: {
      getUser: () =>
        Promise.resolve(
          fake.user
            ? { data: { user: fake.user }, error: null }
            : { data: { user: null }, error: { message: 'no session' } },
        ),
    },
    from: (table: string) => chain(table),
    rpc: (name: string, args?: unknown) => {
      fake.calls.push(['rpc', name, args])
      return Promise.resolve(fake.rpc)
    },
  }
}
