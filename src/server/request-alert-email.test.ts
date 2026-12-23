import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  requestAlertMessage,
  sendRequestAlertEmail,
} from './request-alert-email'

const config = {
  key: 'secret',
  sender: 'requests@example.com',
  origin: 'https://crm.example.com',
}

const alert = {
  organization_id: 'org-1',
  email: 'dana@example.com',
  company_name: 'Evergreen Lawn',
  time_zone: 'America/Edmonton',
  request_count: 3,
  request_id: 'req-1',
  submitted_at: '2026-07-21T21:15:00.123456+00:00',
  service_names: ['Lawn mowing', 'Aeration', 'Edging', 'Pruning'],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('requestAlertMessage', () => {
  it('describes a catch-up by its latest request', () => {
    const message = requestAlertMessage(alert, config.origin)
    expect(message.subject).toBe('3 new online requests for Evergreen Lawn')
    expect(message.text).toBe(
      [
        'Evergreen Lawn has 3 new online requests.',
        'Latest: Lawn mowing, Aeration, Edging +1 more. Submitted Jul 21, 2026, 3:15 p.m.',
        'Open the latest request: https://crm.example.com/requests?org=org-1&id=req-1',
        'Turn these emails off: https://crm.example.com/requests?org=org-1',
      ].join('\n'),
    )
    expect(message.html).toContain('>Open the latest request</a>')
    expect(message.html).toContain(
      'href="https://crm.example.com/requests?org=org-1&amp;id=req-1"',
    )
  })

  it('uses the singular for one request', () => {
    const message = requestAlertMessage(
      { ...alert, request_count: 1, service_names: ['Snow clearing'] },
      config.origin,
    )
    expect(message.subject).toBe('1 new online request for Evergreen Lawn')
    expect(message.text).toContain(
      'Evergreen Lawn has 1 new online request.\nSnow clearing. Submitted',
    )
    expect(message.text).toContain('\nOpen the request: ')
    expect(message.text).not.toContain('Latest')
  })

  it('escapes HTML, drops line breaks and cuts long names', () => {
    const message = requestAlertMessage(
      {
        ...alert,
        company_name: `<b>A</b>\r\nBcc: x ${'c'.repeat(100)}`,
        service_names: [`"&'<i>\n${'s'.repeat(100)}`],
      },
      config.origin,
    )
    expect(message.subject).not.toMatch(/[\r\n]/)
    const company = message.subject.replace('3 new online requests for ', '')
    expect(company).toHaveLength(80)
    expect(message.text).toContain(`Latest: "&'<i> ${'s'.repeat(53)}. `)
    expect(message.html).not.toContain('<b>')
    expect(message.html).not.toContain('<i>')
    expect(message.html).toContain('&quot;&amp;&#39;&lt;i&gt;')
  })

  it.each(['Factory', 'posix/America/Edmonton'])(
    'reads in UTC when Node rejects the time zone %s',
    (time_zone) => {
      const message = requestAlertMessage(
        { ...alert, time_zone },
        config.origin,
      )
      expect(message.text).toContain('Submitted Jul 21, 2026, 9:15 p.m. UTC')
    },
  )

  it('uses nothing about the customer', () => {
    const customer = {
      contact_name: 'Maya Lindqvist',
      contact_email: 'maya@example.net',
      contact_phone: '(403) 555-0111',
      address: '18 Sample Ridge Way NW',
      notes: 'Side gate is unlocked.',
    }
    const message = JSON.stringify(
      requestAlertMessage({ ...alert, ...customer }, config.origin),
    )
    for (const value of Object.values(customer))
      expect(message).not.toContain(value)
  })
})

describe('sendRequestAlertEmail', () => {
  const stubFetch = (result: Response | Error) => {
    const fetch = vi.fn(() =>
      result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result),
    )
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('posts once to Resend with a timeout', async () => {
    const fetch = stubFetch(new Response('{"id":"email-1"}'))
    await expect(sendRequestAlertEmail(config, alert)).resolves.toEqual({
      outcome: 'sent',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: 'requests@example.com',
      to: ['dana@example.com'],
    })
  })

  it.each([
    [400, 'failed'],
    [422, 'failed'],
    [429, 'failed'],
    [503, 'failed'],
    [500, 'unknown'],
    [502, 'unknown'],
    [504, 'unknown'],
  ])('classes HTTP %i as %s', async (status, outcome) => {
    stubFetch(new Response('{}', { status }))
    await expect(sendRequestAlertEmail(config, alert)).resolves.toEqual({
      outcome,
      code: `HTTP ${status}`,
    })
  })

  it.each([
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'ENETUNREACH',
    'EHOSTUNREACH',
    'UND_ERR_CONNECT_TIMEOUT',
  ])('classes a %s connection error as failed', async (code) => {
    stubFetch(new TypeError('fetch failed', { cause: { code } }))
    await expect(sendRequestAlertEmail(config, alert)).resolves.toEqual({
      outcome: 'failed',
      code,
    })
  })

  it.each([
    [
      'a reset',
      new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    ],
    ['a timeout', new DOMException('aborted', 'TimeoutError')],
    ['anything else', new Error('boom')],
  ])('classes %s as unknown', async (_name, error) => {
    stubFetch(error)
    await expect(sendRequestAlertEmail(config, alert)).resolves.toMatchObject({
      outcome: 'unknown',
    })
  })

  it('classes a 2xx without a message id as unknown', async () => {
    stubFetch(new Response('{}'))
    await expect(sendRequestAlertEmail(config, alert)).resolves.toMatchObject({
      outcome: 'unknown',
    })
  })
})
