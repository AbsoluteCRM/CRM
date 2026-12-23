import { z } from 'zod'

const month = z.iso
  .date()
  .refine((d) => d.endsWith('-01') && !d.startsWith('0000'))
const integer = z.int().min(0).max(2147483647)
const cents = z
  .string()
  .regex(/^\d{1,19}$/)
  .refine((s) => /^\d{1,19}$/.test(s) && BigInt(s) <= 9223372036854775807n)
const rate = z
  .object({ basis: z.enum(['monthly', 'per_visit']), cents })
  .nullable()
const offerSchema = z
  .discriminatedUnion('mode', [
    z.object({ mode: z.literal('flat'), value: cents }),
    z.object({
      mode: z.literal('percent'),
      value: z.string().regex(/^\d{1,3}(\.\d{1,4})?$/),
    }),
  ])
  .nullable()
const jobId = z.uuid().toLowerCase()
export const valuePeriod = z
  .object({ savedRouteId: z.uuid(), startMonth: month, endMonth: month })
  .refine((p) => p.startMonth <= p.endMonth)
export const valueSave = valuePeriod
  .safeExtend({
    revision: integer.min(1),
    version: integer,
    patch: z.object({
      rates: z.array(z.object({ jobId, rate })),
      counts: z.array(z.object({ jobId, month, visits: integer.nullable() })),
      offer: offerSchema.optional(),
    }),
  })
  .refine(
    ({ patch: { rates, counts, offer }, startMonth, endMonth }) =>
      (rates.length + counts.length > 0 || offer !== undefined) &&
      new Set(rates.map((r) => r.jobId)).size === rates.length &&
      new Set(counts.map((c) => c.jobId + c.month)).size === counts.length &&
      counts.every((c) => c.month >= startMonth && c.month <= endMonth),
  )
export const valueSnapshot = z.object({
  revision: integer,
  version: integer,
  fingerprint: z.string(),
  missing: z.boolean(),
  offer: offerSchema,
  jobs: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      frequency: z.string().nullable(),
      price: z.string().nullable(),
      rate,
      months: z.array(
        z.object({
          month,
          active: z.boolean(),
          scheduled: integer,
          override: integer.nullable(),
        }),
      ),
    }),
  ),
})
export type Snapshot = z.infer<typeof valueSnapshot>
export type ValueSave = z.infer<typeof valueSave>

export async function readPeriod(
  start: string,
  end: string,
  read: (chunk: string) => Promise<Snapshot>,
) {
  const result = await read(start)
  for (let year = Number(start.slice(0, 4)) + 1; year <= 9999; year++) {
    const next = String(year).padStart(4, '0') + start.slice(4)
    if (next > end) break
    const part = await read(next)
    if (
      part.revision !== result.revision ||
      part.version !== result.version ||
      part.fingerprint !== result.fingerprint
    )
      return null
    result.missing ||= part.missing
    result.jobs.forEach((job, i) => job.months.push(...part.jobs[i].months))
  }
  return result
}

export function estimate({ jobs, offer }: Pick<Snapshot, 'jobs' | 'offer'>) {
  const months = new Map<string, bigint>()
  let revenue = 0n
  let incomplete = false
  const rows = jobs.map((job) => {
    const price = job.rate?.cents ?? job.price
    if (price === null) incomplete = true
    let subtotal = 0n
    for (const m of job.months) {
      const units =
        job.rate?.basis === 'monthly'
          ? Number(m.active)
          : (m.override ?? m.scheduled)
      const amount = BigInt(price ?? 0) * BigInt(units)
      months.set(m.month, (months.get(m.month) ?? 0n) + amount)
      subtotal += amount
    }
    revenue += subtotal
    return { ...job, subtotal }
  })
  let payout = null
  if (offer?.mode === 'flat') payout = BigInt(offer.value)
  if (offer?.mode === 'percent') {
    const [whole, fraction = ''] = offer.value.split('.')
    payout =
      (revenue * BigInt(whole + fraction.padEnd(4, '0')) + 500000n) / 1000000n
  }
  return {
    rows,
    months,
    revenue,
    incomplete,
    payout,
    retained: payout === null ? null : revenue - payout,
  }
}
