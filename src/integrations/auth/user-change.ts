/**
 * Calls `clear` when the signed-in user changes (sign-out, sign-in as someone
 * else), never for the first lookup or a token refresh of the same user.
 */
export function createUserChangeTracker(clear: () => void) {
  let last: string | null | undefined
  return (userId: string | null) => {
    if (last !== undefined && last !== userId) clear()
    last = userId
  }
}
