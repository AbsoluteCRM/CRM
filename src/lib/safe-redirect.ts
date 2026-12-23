// One path segment and an optional query. Anything else (another host, a
// scheme, a nested path) is refused. That includes the one nested `_authed`
// page, /route-builder/saved/<id>: signing in from there lands on the dashboard.
const SAFE_PATH = /^\/[a-z][a-z-]*(\?[\w.~%=&+-]*)?$/

/** The `redirect` search param if it is a safe page of this app, else null. */
export function safeRedirectPath(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 2048 &&
    SAFE_PATH.test(value)
    ? value
    : null
}
