// One path segment and an optional query, which covers every `_authed` route.
// Anything else (another host, a scheme, a nested path) is refused.
const SAFE_PATH = /^\/[a-z][a-z-]*(\?[\w.~%=&+-]*)?$/

/** The `redirect` search param if it is a safe page of this app, else null. */
export function safeRedirectPath(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 2048 &&
    SAFE_PATH.test(value)
    ? value
    : null
}
