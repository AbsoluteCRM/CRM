import '@tanstack/react-start/server-only'
import { escapeHtml } from './quote-email'
import type { quoteEmailConfig } from './quote-email'

type EmailConfig = ReturnType<typeof quoteEmailConfig>

/** What `claim_request_alert` returns that the email uses. */
export type RequestAlert = {
  organization_id: string
  email: string
  company_name: string
  time_zone: string
  request_count: number
  request_id: string
  submitted_at: string
  service_names: Array<string>
}

/** `failed`: certainly not sent. `unknown`: it may have arrived. */
export type SendOutcome =
  { outcome: 'sent' } | { outcome: 'failed' | 'unknown'; code: string }

// Errors that happen before anything reaches Resend.
const NOT_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])

/** A company or service name as one line of at most `max` characters. */
function oneLine(value: string, max: number) {
  return Array.from(value.replace(/[\r\n\u2028\u2029]+/g, ' '))
    .slice(0, max)
    .join('')
}

/** Postgres accepts time zone names that Node rejects; those read in UTC. */
function submittedAt(iso: string, timeZone: string) {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    }).format(new Date(iso))
  try {
    return format(timeZone)
  } catch {
    return `${format('UTC')} UTC`
  }
}

export function requestAlertMessage(alert: RequestAlert, origin: string) {
  const company = oneLine(alert.company_name, 80)
  const count = alert.request_count
  const several = count > 1
  const noun = several ? 'new online requests' : 'new online request'
  const lead = `${company} has ${count} ${noun}.`
  const names = alert.service_names.map((name) => oneLine(name, 60))
  const more = names.length > 3 ? ` +${names.length - 3} more` : ''
  const services = `${several ? 'Latest: ' : ''}${names.slice(0, 3).join(', ')}${more}`
  const submitted = submittedAt(alert.submitted_at, alert.time_zone)
  const button = several ? 'Open the latest request' : 'Open the request'

  const offUrl = new URL('/requests', origin)
  offUrl.searchParams.set('org', alert.organization_id)
  const openUrl = new URL(offUrl)
  openUrl.searchParams.set('id', alert.request_id)

  return {
    subject: `${count} ${noun} for ${company}`,
    text: `${lead}\n${services}. Submitted ${submitted}\n${button}: ${openUrl.href}\nTurn these emails off: ${offUrl.href}`,
    html: `<div style="max-width:520px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#13241a"><p style="margin:0 0 16px;font-size:18px;line-height:26px;font-weight:bold">${escapeHtml(lead)}</p><p style="margin:0 0 4px">${escapeHtml(services)}</p><p style="margin:0 0 24px;color:#4c5e53">Submitted ${escapeHtml(submitted)}</p><p style="margin:0 0 32px"><a href="${escapeHtml(openUrl.href)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#11301f;color:#f4f2ea;font-weight:bold;text-decoration:none">${button}</a></p><p style="margin:0;border-top:1px solid #e3e1d4;padding-top:16px;font-size:14px;line-height:20px"><a href="${escapeHtml(offUrl.href)}" style="color:#4c5e53;text-decoration:underline">Turn these emails off</a></p></div>`,
  }
}

/** One attempt, no retry. Never returns or logs provider text. */
export async function sendRequestAlertEmail(
  config: EmailConfig,
  alert: RequestAlert,
): Promise<SendOutcome> {
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.sender,
        to: [alert.email],
        ...requestAlertMessage(alert, config.origin),
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const rejected =
        (response.status >= 400 && response.status < 500) ||
        response.status === 503
      return {
        outcome: rejected ? 'failed' : 'unknown',
        code: `HTTP ${response.status}`,
      }
    }
    const result = (await response.json()) as { id?: unknown } | null
    return typeof result?.id === 'string' && result.id.length > 0
      ? { outcome: 'sent' }
      : { outcome: 'unknown', code: 'no message id' }
  } catch (error) {
    const cause = (error as { cause?: { code?: unknown } } | null)?.cause
    const code = typeof cause?.code === 'string' ? cause.code : null
    return code !== null && NOT_CONNECTED.has(code)
      ? { outcome: 'failed', code }
      : {
          outcome: 'unknown',
          code: code ?? (error instanceof Error ? error.name : 'error'),
        }
  }
}
