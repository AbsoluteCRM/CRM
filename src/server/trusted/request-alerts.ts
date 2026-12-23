import '@tanstack/react-start/server-only'
import * as Sentry from '@sentry/tanstackstart-react'

import { quoteEmailConfig } from '../quote-email'
import { sendRequestAlertEmail } from '../request-alert-email'
import { createSupabaseAdminClient } from './supabase-admin'

type Config = ReturnType<typeof quoteEmailConfig>

const TICK_MS = 30_000
// Every database call is bounded, so a hung one can't block later ticks.
const DB_TIMEOUT_MS = 10_000

function emailConfig() {
  try {
    return quoteEmailConfig()
  } catch {
    return null
  }
}

/** The email settings, or null unless this server is meant to send alerts. */
export function requestAlertConfig() {
  if (
    process.env.NODE_ENV !== 'production' ||
    process.env.REQUEST_ALERTS_SENDER !== '1'
  )
    return null
  return emailConfig()
}

/** Reports the first of a run of failures to Sentry, codes only. */
function failureRun(what: string) {
  let reported = false
  return {
    fail(code: string) {
      if (reported) return
      reported = true
      Sentry.captureMessage(`Request alerts: ${what} (${code})`, 'error')
    },
    ok() {
      reported = false
    },
  }
}

/** Claims and sends until nobody else is due. */
export async function sendDueAlerts(
  config: Config,
  sends = failureRun('send failed'),
) {
  const supabase = createSupabaseAdminClient()
  const timeout = () => AbortSignal.timeout(DB_TIMEOUT_MS)
  for (;;) {
    const claim = await supabase
      .rpc('claim_request_alert')
      .abortSignal(timeout())
    if (claim.error) throw claim.error
    const alert = claim.data.at(0)
    if (!alert) return

    const result = await sendRequestAlertEmail(config, alert)
    if (result.outcome === 'sent') {
      sends.ok()
      const { error } = await supabase
        .from('request_alert_opt_ins')
        // The claimed string itself: a Date would drop the microseconds.
        .update({ alerted_through: alert.alerted_through })
        .eq('organization_id', alert.organization_id)
        .eq('member_id', alert.member_id)
        .eq('user_id', alert.user_id)
        .lt('alerted_through', alert.alerted_through)
        .abortSignal(timeout())
      if (error) throw error
      continue
    }
    sends.fail(result.code)
    // After an unknown outcome the attempt keeps counting: it may have arrived.
    if (result.outcome === 'failed') {
      const { error } = await supabase
        .from('request_alert_attempts')
        .update({ failed: true })
        .eq('id', alert.attempt_id)
        .abortSignal(timeout())
      if (error) throw error
    }
  }
}

/** Called once at server boot (request-alerts.plugin.ts). */
export function startRequestAlerts() {
  const config = requestAlertConfig()
  if (!config) {
    if (process.env.REQUEST_ALERTS_SENDER === '1' && !emailConfig()) {
      console.warn(
        'Request alerts are off: check SERVER_URL, RESEND_FROM_EMAIL and RESEND_API_KEY.',
      )
    }
    return
  }
  const ticks = failureRun('tick failed')
  const sends = failureRun('send failed')
  let running = false
  setInterval(() => {
    if (running) return
    running = true
    void sendDueAlerts(config, sends)
      .then(ticks.ok, (error: unknown) => {
        const code = (error as { code?: unknown } | null)?.code
        ticks.fail(typeof code === 'string' && code ? code : 'no code')
      })
      .finally(() => {
        running = false
      })
  }, TICK_MS).unref()
}
