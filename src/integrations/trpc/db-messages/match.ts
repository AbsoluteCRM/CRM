import { DB_MESSAGES } from './messages.gen'
import type { DbMessage } from './types'

// A message longer than this is never one of ours, so it isn't even tested.
const MAX_MESSAGE_LENGTH = 1000

// One `%` value: 1 to 200 characters, no double quote (Postgres quotes
// identifiers in its own messages) and no newline.
const VALUE = '[^"\\n]{1,200}'

// A raise format as an anchored pattern: literal text matches itself, `%%`
// matches `%`, and each `%` matches one value.
export function formatToPattern(format: string) {
  let source = ''
  for (let i = 0; i < format.length; i++) {
    if (format[i] === '%' && format[i + 1] === '%') {
      source += '%'
      i++
    } else if (format[i] === '%') source += VALUE
    else source += format[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

// True when `message` is one of `entries` raised under the same SQLSTATE.
export function createRaiseMatcher(entries: ReadonlyArray<DbMessage>) {
  const patterns = new Map<string, RegExp[]>()
  for (const { sqlstate, format } of entries)
    patterns.set(sqlstate, [
      ...(patterns.get(sqlstate) ?? []),
      formatToPattern(format),
    ])
  return (code: string | undefined, message: string) =>
    code !== undefined &&
    message.length <= MAX_MESSAGE_LENGTH &&
    (patterns.get(code) ?? []).some((pattern) => pattern.test(message))
}

// The messages our SQL functions raise on purpose (messages.gen.ts).
export const isOwnRaise = createRaiseMatcher(DB_MESSAGES)
