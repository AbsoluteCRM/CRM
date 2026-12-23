import { expect, it } from 'vitest'
import { estimate, readPeriod, valueSave } from './route-value'

const id = '12345678-1234-4123-8123-123456789012'
const month = '2026-01-01'
const jan = { month, active: true, scheduled: 4, override: null }
const job = {
  id,
  title: 'Lawn',
  frequency: 'weekly',
  price: '7500',
  rate: null,
  months: [jan],
}
const percent = (value: string) => ({ mode: 'percent' as const, value })
const snapshot = {
  jobs: [job],
  offer: percent('70'),
  revision: 1,
  version: 0,
  missing: false,
  fingerprint: 'a',
}
it('charges full overlapping months even without visits and rounds once', () => {
  const fee = {
    ...job,
    rate: { basis: 'monthly' as const, cents: '30000' },
    months: [
      { ...jan, scheduled: 0 },
      { ...jan, month: '2026-02-01', active: false },
    ],
  }
  expect(estimate({ jobs: [job, fee], offer: percent('70') })).toMatchObject({
    revenue: 60000n,
    payout: 42000n,
    retained: 18000n,
  })
  expect(
    estimate({ jobs: [{ ...job, price: '750000' }], offer: percent('33.3333') })
      .payout,
  ).toBe(999999n)
  expect(
    estimate({ jobs: [{ ...job, price: '1' }], offer: percent('12.5') }).payout,
  ).toBe(1n)
})
it('replaces monthly counts with zero and preserves flat offers', () => {
  const result = estimate({
    jobs: [
      {
        ...job,
        months: [
          { ...jan, override: 0 },
          { ...jan, month: '2026-02-01' },
        ],
      },
    ],
    offer: { mode: 'flat', value: '40000' },
  })
  expect([...result.months.values()]).toEqual([0n, 30000n])
  expect(result.retained).toBe(-10000n)
})
it('rejects invalid periods, duplicates and overflow', () => {
  const count = { jobId: id, month, visits: 0 }
  const save = {
    savedRouteId: id,
    startMonth: month,
    endMonth: month,
    revision: 1,
    version: 0,
    patch: { rates: [], counts: [count] },
  }
  expect(valueSave.safeParse(save).success).toBe(true)
  for (const edit of [
    { startMonth: '2026-02-01' },
    { endMonth: '2026-02-02' },
    { patch: { rates: [], counts: [count, count] } },
    {
      patch: {
        ...save.patch,
        offer: { mode: 'flat', value: '9223372036854775808' },
      },
    },
  ])
    expect(valueSave.safeParse({ ...save, ...edit }).success).toBe(false)
})
it('chunks across years and rejects mixed snapshots', async () => {
  const read = async (chunk: string) =>
    structuredClone({
      ...snapshot,
      jobs: [{ ...job, months: [{ ...jan, month: chunk }] }],
    })
  const end = '2027-01-01'
  expect((await readPeriod(month, end, read))?.jobs[0].months).toHaveLength(2)
  expect(
    await readPeriod(month, end, async (chunk) => ({
      ...(await read(chunk)),
      fingerprint: chunk,
    })),
  ).toBeNull()
})
