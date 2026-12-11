/** Largest money amount accepted from a client, in cents (fits a 32-bit column). */
export const MAX_CENTS = 1_000_000_000

/** Most procedures one HTTP request may batch. The client link splits larger batches. */
export const MAX_BATCH_SIZE = 20
