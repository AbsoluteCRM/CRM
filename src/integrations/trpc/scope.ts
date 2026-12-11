import { dbError, notFound } from './errors'

import type { SupabaseServerClient } from '#/lib/supabase/server'

/** The parts of an organizationProcedure context that router helpers use. */
export type OrgCtx = { supabase: SupabaseServerClient; organizationId: string }

/**
 * Throws NOT_FOUND unless the row is in the verified org. Run it before a
 * security-definer RPC, which would otherwise act on any org's id.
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
