// Update bodies can hold undefined fields: postgrest-js sends them through
// JSON.stringify, which drops them, so only the fields given are written.

/** A refine for update inputs: some field other than `id` is set. */
export const hasChanges =
  (id: string) =>
  (input: Record<string, unknown>): boolean =>
    Object.entries(input).some(([key, v]) => key !== id && v !== undefined)

/** Blank becomes null (clears the column); undefined stays (leaves it). */
export const blankToNull = (v: string | null | undefined) =>
  v === undefined ? undefined : v || null
