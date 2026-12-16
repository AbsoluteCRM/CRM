-- Keep elevated access behind the office check in the unexposed schema,
-- matching preview_saved_route and the other saved-route entry points.
alter function public.route_deployment_outlook(uuid,jsonb) set schema private;

create function public.route_deployment_outlook(p_org uuid, p_input jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.route_deployment_outlook(p_org,p_input)
$$;
revoke all on function public.route_deployment_outlook(uuid,jsonb) from public,anon,service_role;
grant execute on function public.route_deployment_outlook(uuid,jsonb) to authenticated;
