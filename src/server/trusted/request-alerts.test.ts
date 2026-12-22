import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  requestAlertConfig,
  sendDueAlerts,
  startRequestAlerts,
} from './request-alerts'

const captureMessage = vi.hoisted(() => vi.fn())
vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage }))

type Call = Array<[string, ...Array<unknown>]>
type Result = { data: unknown; error: null | { code: string } }

const db = vi.hoisted(() => ({
  claims: [] as Array<Result | 'hang'>,
  writes: [] as Array<Call>,
}))

vi.mock('./supabase-admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: () => ({
      abortSignal: (signal: AbortSignal) => {
        const next = db.claims.shift() ?? { data: [], error: null }
        if (next !== 'hang') return Promise.resolve(next)
        return new Promise((resolve) =>
          signal.addEventListener('abort', () =>
            resolve({ data: null, error: { code: 'ABORTED' } }),
          ),
        )
      },
    }),
    from: (table: string) => {
      const call: Call = [['from', table]]
      const query: Record<string, unknown> = {}
      for (const method of ['update', 'eq', 'lt'])
        query[method] = (...args: Array<unknown>) => {
          call.push([method, ...args])
          return query
        }
      query.abortSignal = () => {
        db.writes.push(call)
        return Promise.resolve({ error: null })
      }
      return query
    },
  }),
}))

const config = {
  key: 'secret',
  sender: 'requests@example.com',
  origin: 'https://crm.example.com',
}

const alert = {
  attempt_id: 'attempt-1',
  organization_id: 'org-1',
  member_id: 'member-1',
  user_id: 'user-1',
  email: 'dana@example.com',
  company_name: 'Evergreen Lawn',
  time_zone: 'America/Edmonton',
  request_count: 1,
  request_id: 'req-1',
  submitted_at: '2026-12-21T21:15:00.123456+00:00',
  service_names: ['Snow clearing'],
  alerted_through: '2026-12-21T21:15:30.987654+00:00',
}

const claimed = (row = alert): Result => ({ data: [row], error: null })

function stubEnv(env: Record<string, string> = {}) {
  for (const [name, value] of Object.entries({
    NODE_ENV: 'production',
    REQUEST_ALERTS_SENDER: '1',
    RESEND_API_KEY: 'secret',
    RESEND_FROM_EMAIL: 'requests@example.com',
    SERVER_URL: 'https://crm.example.com',
    ...env,
  }))
    vi.stubEnv(name, value)
}

const respond = (status: number, body = '{"id":"email-1"}') => {
  const fetch = vi.fn(() => Promise.resolve(new Response(body, { status })))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

beforeEach(() => {
  db.claims = []
  db.writes = []
  captureMessage.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('requestAlertConfig', () => {
  it('needs a production server, the switch and valid email settings', () => {
    stubEnv()
    expect(requestAlertConfig()).toEqual(config)
    const broken: Array<Record<string, string>> = [
      { NODE_ENV: 'development' },
      { NODE_ENV: 'test' },
      { REQUEST_ALERTS_SENDER: '' },
      { REQUEST_ALERTS_SENDER: 'true' },
      { RESEND_API_KEY: '' },
      { RESEND_FROM_EMAIL: 'nobody' },
      { SERVER_URL: 'http://localhost:3000' },
    ]
    for (const env of broken) {
      vi.unstubAllEnvs()
      stubEnv(env)
      expect(requestAlertConfig(), JSON.stringify(env)).toBeNull()
    }
  })
})

describe('sendDueAlerts', () => {
  it('claims and sends until nobody is due', async () => {
    db.claims = [claimed(), claimed({ ...alert, attempt_id: 'attempt-2' })]
    const fetch = respond(200)
    await sendDueAlerts(config)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(db.writes).toHaveLength(2)
  })

  it('moves alerted_through, only forward, with the claimed string', async () => {
    db.claims = [claimed()]
    respond(200)
    await sendDueAlerts(config)
    expect(db.writes).toEqual([
      [
        ['from', 'request_alert_opt_ins'],
        ['update', { alerted_through: '2026-12-21T21:15:30.987654+00:00' }],
        ['eq', 'organization_id', 'org-1'],
        ['eq', 'member_id', 'member-1'],
        ['eq', 'user_id', 'user-1'],
        ['lt', 'alerted_through', '2026-12-21T21:15:30.987654+00:00'],
      ],
    ])
  })

  it('marks an attempt that certainly failed', async () => {
    db.claims = [claimed()]
    respond(422)
    await sendDueAlerts(config)
    expect(db.writes).toEqual([
      [
        ['from', 'request_alert_attempts'],
        ['update', { failed: true }],
        ['eq', 'id', 'attempt-1'],
      ],
    ])
  })

  it('writes nothing when the outcome is unknown', async () => {
    db.claims = [claimed()]
    respond(500)
    await sendDueAlerts(config)
    expect(db.writes).toEqual([])
  })
})

describe('startRequestAlerts', () => {
  it('does nothing without both settings', () => {
    vi.useFakeTimers()
    stubEnv({ REQUEST_ALERTS_SENDER: '' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    startRequestAlerts()
    expect(vi.getTimerCount()).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })

  it('says so once when told to send but the email settings are invalid', () => {
    vi.useFakeTimers()
    stubEnv({ RESEND_API_KEY: '' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    startRequestAlerts()
    expect(vi.getTimerCount()).toBe(0)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('keeps ticking after failed and hung ticks, reporting a run once', async () => {
    vi.useFakeTimers()
    // AbortSignal.timeout ignores fake timers.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), ms)
      return controller.signal
    })
    stubEnv()
    const fetch = respond(200)
    db.claims = [{ data: null, error: { code: 'PGRST000' } }, 'hang', claimed()]
    startRequestAlerts()
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(captureMessage).toHaveBeenCalledTimes(1)
    expect(captureMessage).toHaveBeenCalledWith(
      'Request alerts: tick failed (PGRST000)',
      'error',
    )
  })

  it('skips a tick while one is still running', async () => {
    vi.useFakeTimers()
    stubEnv()
    db.claims = ['hang', claimed()]
    // Never aborts, so the first tick never ends.
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
      new AbortController().signal,
    )
    const fetch = respond(200)
    startRequestAlerts()
    await vi.advanceTimersByTimeAsync(90_000)
    expect(fetch).not.toHaveBeenCalled()
    expect(db.claims).toHaveLength(1)
  })
})
