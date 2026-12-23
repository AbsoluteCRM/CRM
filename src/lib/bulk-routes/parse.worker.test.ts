import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { xlsx } from '#/test/xlsx-fixtures'
import type { ParseRequest } from './parse.worker'

const worker: {
  onmessage?: (event: { data: ParseRequest }) => Promise<void>
  postMessage: ReturnType<typeof vi.fn>
} = { postMessage: vi.fn() }

beforeEach(async () => {
  vi.stubGlobal('self', worker)
  await import('./parse.worker')
})
afterEach(() => {
  vi.unstubAllGlobals()
  worker.postMessage.mockClear()
})

const send = async (data: ParseRequest) => {
  await worker.onmessage!({ data })
  return worker.postMessage.mock.lastCall?.[0]
}
const bytes = new TextEncoder().encode('Address;Packages\n1 A St;2\n')

describe('the parse worker', () => {
  it('answers with the id and the sheets', async () => {
    expect(await send({ id: 1, format: 'csv', bytes })).toMatchObject({
      id: 1,
      ok: true,
      file: { separator: ';' },
    })
    expect(
      await send({ id: 2, format: 'csv', bytes, separator: ',' }),
    ).toMatchObject({ id: 2, ok: true, file: { separator: ',' } })
    expect(
      await send({
        id: 3,
        format: 'xlsx',
        bytes: await xlsx([{ name: 'S', rows: [['Address']] }]),
      }),
    ).toMatchObject({ id: 3, ok: true, file: { separator: null } })
  })

  it('answers with a refusal', async () => {
    expect(
      await send({ id: 4, format: 'csv', bytes: new Uint8Array() }),
    ).toEqual({ id: 4, ok: false, message: 'This file is empty' })
    expect(await send({ id: 5, format: 'xlsx', bytes })).toEqual({
      id: 5,
      ok: false,
      message: "Couldn't read this file",
    })
  })
})
