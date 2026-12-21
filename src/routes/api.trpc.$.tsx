import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { createFileRoute } from '@tanstack/react-router'

import { createTRPCContext } from '#/integrations/trpc/init'
import { MAX_BATCH_SIZE } from '#/integrations/trpc/limits'
import { trpcRouter } from '#/integrations/trpc/router'

function handler({ request }: { request: Request }) {
  return fetchRequestHandler({
    req: request,
    router: trpcRouter,
    endpoint: '/api/trpc',
    createContext: createTRPCContext,
    maxBatchSize: MAX_BATCH_SIZE,
  })
}

export const Route = createFileRoute('/api/trpc/$')({
  server: {
    handlers: {
      GET: handler,
      POST: handler,
    },
  },
})
