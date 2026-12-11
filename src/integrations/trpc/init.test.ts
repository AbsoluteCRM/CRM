import { TRPCError } from '@trpc/server'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import superjson from 'superjson'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { dbError } from './errors'
import { createTRPCRouter, publicProcedure } from './init'

const router = createTRPCRouter({
  validated: publicProcedure
    .input(z.object({ name: z.string().min(1, 'Name is required') }))
    .query(() => 'ok'),
  plain: publicProcedure.query(() => {
    throw new Error('connect ECONNREFUSED 10.0.0.1:5432')
  }),
  deliberate: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Failed to verify organization membership',
      cause: { message: 'relation "organization_members" does not exist' },
    })
  }),
  db: publicProcedure.query(() => {
    throw dbError({ message: 'connection to 10.0.0.1 refused', code: 'XX000' })
  }),
})

async function call(path: string, input?: unknown) {
  const url = new URL(`http://localhost/api/trpc/${path}`)
  if (input !== undefined) {
    url.searchParams.set('input', JSON.stringify(superjson.serialize(input)))
  }
  const res = await fetchRequestHandler({
    endpoint: '/api/trpc',
    req: new Request(url),
    router,
    createContext: () => ({}) as never,
  })
  const body = (await res.json()) as {
    error: { json: { message: string } }
  }
  return body.error.json.message
}

describe('errorFormatter', () => {
  it('shows a ZodError as its first issue message', async () => {
    expect(await call('validated', { name: '' })).toBe('Name is required')
  })

  it('genericizes an INTERNAL error wrapped from a plain Error', async () => {
    const message = await call('plain')
    expect(message).not.toContain('ECONNREFUSED')
    expect(message).toBe('Something went wrong. Please try again.')
  })

  it('keeps deliberate TRPCError messages', async () => {
    expect(await call('deliberate')).toBe(
      'Failed to verify organization membership',
    )
    expect(await call('db')).toBe('Database error')
  })
})
