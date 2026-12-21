import * as Sentry from '@sentry/tanstackstart-react'
import { TRPCError, initTRPC } from '@trpc/server'
import superjson from 'superjson'
import { ZodError, z } from 'zod'

import { can, isOrgRole } from '#/integrations/organization/permissions'
import { createSupabaseServerClient } from '#/lib/supabase/server'

// Create a new Supabase client for each request.
// This preserves the authentication cookies for the current request.
export function createTRPCContext(opts?: { req?: Request }) {
  return {
    supabase: createSupabaseServerClient(),
    headers: opts?.req?.headers ?? new Headers(),
  }
}

const t = initTRPC.context<ReturnType<typeof createTRPCContext>>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    const cause = error.cause
    // Input validation: show the first issue, not the JSON issue list.
    if (cause instanceof ZodError) {
      return {
        ...shape,
        message: cause.issues[0]?.message ?? 'Some of the values are not valid',
      }
    }
    // tRPC wraps a plain thrown Error as INTERNAL_SERVER_ERROR with the same
    // message. Those can carry config or driver text, so clients get a
    // generic message (Sentry still captures the original). Deliberate
    // TRPCErrors, including dbError's, have their own message and are kept.
    if (
      error.code === 'INTERNAL_SERVER_ERROR' &&
      cause instanceof Error &&
      error.message === cause.message
    ) {
      return { ...shape, message: 'Something went wrong. Please try again.' }
    }
    return shape
  },
})

export const createTRPCRouter = t.router
const baseProcedure = t.procedure.use(
  Sentry.trpcMiddleware({ attachRpcInput: false }),
)
export const publicProcedure = baseProcedure

// Require a valid Supabase user.
export const protectedProcedure = baseProcedure.use(async ({ ctx, next }) => {
  const {
    data: { user },
    error,
  } = await ctx.supabase.auth.getUser()

  if (error || !user) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
    })
  }

  return next({
    ctx: {
      ...ctx,
      user,
    },
  })
})

// Require active membership in the requested organization.
export const organizationProcedure = protectedProcedure
  .input(
    z.object({
      organizationId: z.string().uuid(),
    }),
  )
  .use(async ({ ctx, input, next }) => {
    const { data, error } = await ctx.supabase
      .from('organization_members')
      .select('id, organization_id, role, status')
      .eq('organization_id', input.organizationId)
      .eq('user_id', ctx.user.id)
      .eq('status', 'active')
      .maybeSingle()

    if (error) {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Failed to verify organization membership',
        cause: error,
      })
    }

    if (!data || !isOrgRole(data.role)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'You do not have access to this organization',
      })
    }

    return next({
      ctx: {
        ...ctx,
        organizationId: data.organization_id,
        memberId: data.id,
        role: data.role,
      },
    })
  })

// Require a specific permission within the verified organization.
export function requireOrgPermission(permission: keyof typeof can) {
  return organizationProcedure.use(({ ctx, next }) => {
    if (!can[permission](ctx.role)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'You do not have permission to do that',
      })
    }

    return next({ ctx })
  })
}
