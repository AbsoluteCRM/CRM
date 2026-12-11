import { dbError, notFound } from './errors'

import type { SupabaseServerClient } from '#/lib/supabase/server'

/** The parts of an organizationProcedure context that router helpers use. */
export type OrgCtx = { supabase: SupabaseServerClient; organizationId: string }

/**
 * Throws NOT_FOUND unless the row is in the active org. Security-definer RPCs
 * check the caller's role in the row's own org, which can be another org the
 * caller belongs to, so this keeps them inside the active one.
 */
export async function assertInOrg(
  ctx: OrgCtx,
  table: 'crews' | 'organization_members' | 'time_off',
  id: string,
  what: string,
) {
  const { data, error } = await ctx.supabase
    .from(table)
    .select('id')
    .eq('organization_id', ctx.organizationId)
    .eq('id', id)
    .maybeSingle()
  if (error) throw dbError(error)
  if (!data) throw notFound(what)
}
