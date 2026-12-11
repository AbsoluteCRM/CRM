-- Route planning: auto-assigning visits to draft routes, the route optimizer's
-- database half (ADR 0015; nothing here calls a solver), and scheduling an
-- approved request.
--
-- Auto-assignment: generate_draft_routes(org, date) puts a date's scheduled,
-- unrouted visits on draft routes by service area. Runs as the caller
-- (security invoker), so the office-staff RLS on routes, route_stops, visits,
-- jobs and properties decides access; it also checks the role explicitly.
-- See docs/database/tables/crews-routing.md and docs/plans/auto-assign-routes.md.
--
-- Owning crew, in order (roadmap decision D1 and Q4):
--   1. jobs.preferred_crew_id, when that crew is not archived;
--   2. the rotation crew for the visit date's ISO weekday on the property's
--      service area (service_area_rotations);
--   3. the area's crew.
-- Where the service area comes from: properties.service_area_id, which the
-- service-areas triggers keep current (priority desc, smaller area, oldest).

------------------------------------------------------------------------------
-- private.order_stops: straight-line visiting order (pure)
------------------------------------------------------------------------------

-- Returns the order to visit p_points, as indexes into the array. Nearest
-- neighbour from p_origin, then 2-opt passes on the open path (the origin
-- stays first and nothing returns to it) until no reversal shortens the path
-- or 100 passes have run. Distances are ST_Distance on geography (metres, as
-- the crow flies; no roads). A null origin makes point 1 the fixed first stop.
-- Ties break toward the lower index, so the result is deterministic.
create function private.order_stops(p_origin extensions.geography, p_points extensions.geography[])
returns integer[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer := coalesce(cardinality(p_points), 0);
  shift integer := case when p_origin is null then 0 else 1 end;
  m integer := n + shift;            -- nodes: the origin (if any), then the points
  nodes extensions.geography[];
  d double precision[];              -- flat m x m matrix: d[(a - 1) * m + b]
  tour integer[];
  seen boolean[];
  a integer;
  b integer;
  c integer;
  e integer;
  best integer;
  best_d double precision;
  delta double precision;
  improved boolean;
  passes integer := 0;
  i integer;
  j integer;
  result integer[] := '{}';
begin
  if n = 0 then
    return result;
  end if;
  if n = 1 then
    return array[1];
  end if;

  nodes := case when p_origin is null then p_points else array[p_origin] || p_points end;

  d := array_fill(0::double precision, array[m * m]);
  for a in 1..m loop
    for b in a + 1..m loop
      d[(a - 1) * m + b] := extensions.st_distance(nodes[a], nodes[b]);
      d[(b - 1) * m + a] := d[(a - 1) * m + b];
    end loop;
  end loop;

  -- Nearest neighbour from node 1.
  tour := array[1];
  seen := array_fill(false, array[m]);
  seen[1] := true;
  for i in 2..m loop
    best := null;
    best_d := null;
    a := tour[i - 1];
    for b in 1..m loop
      if not seen[b] and (best is null or d[(a - 1) * m + b] < best_d) then
        best := b;
        best_d := d[(a - 1) * m + b];
      end if;
    end loop;
    tour := tour || best;
    seen[best] := true;
  end loop;

  -- 2-opt: reverse tour[i..j] when that shortens the path. Position 1 is fixed.
  loop
    improved := false;
    for i in 2..m - 1 loop
      for j in i + 1..m loop
        a := tour[i - 1];
        b := tour[i];
        c := tour[j];
        delta := d[(a - 1) * m + c] - d[(a - 1) * m + b];
        if j < m then
          e := tour[j + 1];
          delta := delta + d[(b - 1) * m + e] - d[(c - 1) * m + e];
        end if;
        if delta < -0.001 then
          tour := tour[1:i - 1] || (
            select coalesce(array_agg(tour[k] order by k desc), '{}')
            from generate_series(i, j) k
          ) || tour[j + 1:m];
          improved := true;
        end if;
      end loop;
    end loop;
    passes := passes + 1;
    exit when not improved or passes >= 100;
  end loop;

  -- Node numbers back to indexes into p_points.
  for i in 1 + shift..m loop
    result := result || (tour[i] - shift);
  end loop;
  return result;
end;
$$;

grant execute on function private.order_stops(extensions.geography, extensions.geography[]) to authenticated;

------------------------------------------------------------------------------
-- generate_draft_routes
------------------------------------------------------------------------------

-- Returns
--   { "assigned": n, "routes_created": n, "remaining": n,
--     "unassigned": [ { "visit_id": uuid, "reason": text }, ... ] }
-- reason is one of: no_location (the property has no map location),
-- no_area (no service area covers it and no preferred crew), area_has_no_crew,
-- crew_archived (the owning crew is archived), route_locked (the crew's route
-- for the date is published, in progress or completed). `remaining` counts
-- eligible visits beyond the 500 handled per call; run again to place them.
--
-- One transaction: any error undoes everything. Runs for one org and date at
-- a time (advisory lock). Existing stops, locked stops and non-draft routes
-- are never changed; new stops are appended after the highest sequence with
-- travel_distance_m set from straight-line distance. travel_duration_s and
-- the planned times stay null. A second run places nothing new.
create function public.generate_draft_routes(p_organization_id uuid, p_date date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max constant integer := 500;
  v_total integer;
  v_ids uuid[];
  v_crews uuid[];
  v_reasons text[];
  v_crew uuid;
  v_route uuid;
  v_status public.route_status;
  v_start extensions.geography;
  v_origin extensions.geography;
  v_base integer;
  v_visit_ids uuid[];
  v_points extensions.geography[];
  v_order integer[];
  v_assigned integer := 0;
  v_created integer := 0;
  v_unassigned jsonb;
begin
  if p_organization_id is null or p_date is null then
    raise exception 'organization and date are required' using errcode = '22023';
  end if;
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'not allowed to build routes' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('generate_draft_routes:' || p_organization_id::text || ':' || p_date::text, 0)
  );

  -- Classify the eligible visits: each gets a crew or a reason.
  select coalesce(max(x.total), 0),
         coalesce(array_agg(x.visit_id order by x.ord), '{}'),
         coalesce(array_agg(x.crew_id order by x.ord), '{}'),
         coalesce(array_agg(x.reason order by x.ord), '{}')
  into v_total, v_ids, v_crews, v_reasons
  from (
    select b.visit_id, b.ord, b.total,
      case
        when b.no_location then null
        when b.pref_id is not null and not b.pref_archived then b.pref_id
        when b.area_id is null or b.owner_id is null or b.owner_archived then null
        else b.owner_id
      end as crew_id,
      case
        when b.no_location then 'no_location'
        when b.pref_id is not null and not b.pref_archived then null
        when b.area_id is null then case when b.pref_id is not null then 'crew_archived' else 'no_area' end
        when b.owner_id is null then 'area_has_no_crew'
        when b.owner_archived then 'crew_archived'
        else null
      end as reason
    from (
      select vi.id as visit_id,
             row_number() over (order by vi.window_start nulls last, vi.id) as ord,
             count(*) over () as total,
             pr.location is null as no_location,
             j.preferred_crew_id as pref_id,
             pc.archived_at is not null as pref_archived,
             pr.service_area_id as area_id,
             oc.id as owner_id,
             oc.archived_at is not null as owner_archived
      from public.visits vi
      join public.jobs j
        on j.organization_id = vi.organization_id and j.id = vi.job_id
      join public.properties pr
        on pr.organization_id = vi.organization_id and pr.id = vi.property_id
      left join public.crews pc
        on pc.organization_id = vi.organization_id and pc.id = j.preferred_crew_id
      left join public.service_areas sa
        on sa.organization_id = pr.organization_id and sa.id = pr.service_area_id
      left join public.service_area_rotations rot
        on rot.organization_id = sa.organization_id and rot.service_area_id = sa.id
           and rot.weekday = extract(isodow from p_date)::smallint
      left join public.crews oc
        on oc.organization_id = sa.organization_id and oc.id = coalesce(rot.crew_id, sa.crew_id)
      where vi.organization_id = p_organization_id
        and vi.scheduled_date = p_date
        and vi.status = 'scheduled'
        and not exists (
          select 1 from public.route_stops rs
          where rs.organization_id = vi.organization_id and rs.visit_id = vi.id
        )
      order by vi.window_start nulls last, vi.id
      limit c_max
    ) b
  ) x;

  select coalesce(jsonb_agg(
           jsonb_build_object('visit_id', t.vid, 'reason', t.reason) order by t.ord
         ), '[]'::jsonb)
  into v_unassigned
  from unnest(v_ids, v_reasons) with ordinality as t(vid, reason, ord)
  where t.reason is not null;

  for v_crew in
    select distinct c from unnest(v_crews) c where c is not null order by c
  loop
    select array_agg(t.vid order by t.ord)
    into v_visit_ids
    from unnest(v_ids, v_crews) with ordinality as t(vid, cid, ord)
    where t.cid = v_crew;

    -- The crew's route for the date: lock it, or create it the way a manual
    -- create does (the triggers copy depots and the start time, seed the roster).
    select r.id, r.status, r.start_location
    into v_route, v_status, v_start
    from public.routes r
    where r.organization_id = p_organization_id and r.crew_id = v_crew and r.route_date = p_date
    for update;

    if not found then
      v_route := public.create_route(p_organization_id, p_date, v_crew);
      v_created := v_created + 1;
      select r.start_location into v_start from public.routes r
      where r.organization_id = p_organization_id and r.id = v_route;
    elsif v_status not in ('draft', 'optimized') then
      v_unassigned := v_unassigned || (
        select jsonb_agg(jsonb_build_object('visit_id', x, 'reason', 'route_locked'))
        from unnest(v_visit_ids) x
      );
      continue;
    end if;

    -- New stops go after the existing ones, which stay as they are.
    select coalesce(max(rs.sequence), 0) into v_base
    from public.route_stops rs
    where rs.organization_id = p_organization_id and rs.route_id = v_route;

    if v_base > 0 then
      select pr.location into v_origin
      from public.route_stops rs
      join public.visits vi on vi.organization_id = rs.organization_id and vi.id = rs.visit_id
      join public.properties pr on pr.organization_id = vi.organization_id and pr.id = vi.property_id
      where rs.organization_id = p_organization_id and rs.route_id = v_route and rs.sequence = v_base;
    else
      v_origin := v_start;
    end if;

    select array_agg(pr.location order by t.ord)
    into v_points
    from unnest(v_visit_ids) with ordinality as t(vid, ord)
    join public.visits vi on vi.organization_id = p_organization_id and vi.id = t.vid
    join public.properties pr on pr.organization_id = vi.organization_id and pr.id = vi.property_id;

    v_order := private.order_stops(v_origin, v_points);

    insert into public.route_stops (organization_id, route_id, visit_id, sequence, travel_distance_m)
    select p_organization_id, v_route, v_visit_ids[o.pt], v_base + o.k::integer,
           case
             when o.prev is not null
               then round(extensions.st_distance(v_points[o.prev], v_points[o.pt]))::integer
             when v_origin is not null
               then round(extensions.st_distance(v_origin, v_points[o.pt]))::integer
           end
    from (
      select s.pt, s.k, lag(s.pt) over (order by s.k) as prev
      from unnest(v_order) with ordinality as s(pt, k)
    ) o;

    v_assigned := v_assigned + cardinality(v_visit_ids);
  end loop;

  return jsonb_build_object(
    'assigned', v_assigned,
    'routes_created', v_created,
    'remaining', greatest(v_total - c_max, 0),
    'unassigned', v_unassigned
  );
end;
$$;

comment on function public.generate_draft_routes(uuid, date) is
  'Places a date''s scheduled, unrouted visits on draft routes by service area. Straight-line ordering only; no ETAs. security invoker.';

revoke execute on function public.generate_draft_routes(uuid, date) from public, anon, service_role;
grant execute on function public.generate_draft_routes(uuid, date) to authenticated;

------------------------------------------------------------------------------
-- optimizer_inputs
------------------------------------------------------------------------------

-- Returns
--   { "routes": [ { "route_id", "crew_id", "status", "planned_start",
--                   "start": {lon, lat} | null, "end": {lon, lat} | null,
--                   "max_work_minutes": n | null,
--                   "stops": [ { "stop_id", "visit_id", "sequence", "is_locked",
--                                "duration_minutes", "window_start", "window_end",
--                                "lon": n | null, "lat": n | null } ] } ],
--     "skipped": [ { "route_id", "reason" } ] }
-- for the date's draft and optimized routes (all of them, or only
-- p_route_ids). `skipped` names requested routes that were not returned:
-- not_found (no such route on that date in this org) or not_editable
-- (published, in progress or completed). security invoker: office-staff RLS on
-- routes, crews, stops, visits and properties applies on top of the role check.
create function public.optimizer_inputs(p_organization_id uuid, p_date date, p_route_ids uuid[] default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_routes jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if p_organization_id is null or p_date is null then
    raise exception 'organization and date are required' using errcode = '22023';
  end if;
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'not allowed to optimize routes' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'route_id', r.id,
      'crew_id', r.crew_id,
      'status', r.status,
      'planned_start', r.planned_start,
      'start', case when r.start_location is null then null else jsonb_build_object(
        'lon', extensions.st_x(r.start_location::extensions.geometry),
        'lat', extensions.st_y(r.start_location::extensions.geometry)) end,
      'end', case when r.end_location is null then null else jsonb_build_object(
        'lon', extensions.st_x(r.end_location::extensions.geometry),
        'lat', extensions.st_y(r.end_location::extensions.geometry)) end,
      'max_work_minutes', c.max_work_minutes,
      'stops', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'stop_id', rs.id,
            'visit_id', rs.visit_id,
            'sequence', rs.sequence,
            'is_locked', rs.is_locked,
            'duration_minutes', vi.duration_minutes,
            'window_start', vi.window_start,
            'window_end', vi.window_end,
            'lon', pr.longitude,
            'lat', pr.latitude
          ) order by rs.sequence), '[]'::jsonb)
        from public.route_stops rs
        join public.visits vi on vi.organization_id = rs.organization_id and vi.id = rs.visit_id
        join public.properties pr on pr.organization_id = vi.organization_id and pr.id = vi.property_id
        where rs.organization_id = r.organization_id and rs.route_id = r.id
      )
    ) order by r.created_at, r.id), '[]'::jsonb)
  into v_routes
  from public.routes r
  join public.crews c on c.organization_id = r.organization_id and c.id = r.crew_id
  where r.organization_id = p_organization_id
    and r.route_date = p_date
    and r.status in ('draft', 'optimized')
    and (p_route_ids is null or r.id = any (p_route_ids));

  if p_route_ids is not null then
    select coalesce(jsonb_agg(
      jsonb_build_object('route_id', x.id, 'reason', case when r.id is null then 'not_found' else 'not_editable' end)
      order by x.id), '[]'::jsonb)
    into v_skipped
    from (select distinct u as id from unnest(p_route_ids) u) x
    left join public.routes r
      on r.organization_id = p_organization_id and r.id = x.id and r.route_date = p_date
    where not exists (
      select 1 from jsonb_array_elements(v_routes) e where (e ->> 'route_id')::uuid = x.id
    );
  end if;

  return jsonb_build_object('routes', v_routes, 'skipped', v_skipped);
end;
$$;

comment on function public.optimizer_inputs(uuid, date, uuid[]) is
  'What the route optimizer needs for a date: open routes, depots, stops. security invoker with an office-role check.';

revoke execute on function public.optimizer_inputs(uuid, date, uuid[]) from public, anon, service_role;
grant execute on function public.optimizer_inputs(uuid, date, uuid[]) to authenticated;

------------------------------------------------------------------------------
-- apply_optimization_results
------------------------------------------------------------------------------

-- p_routes is an array of
--   { "route_id", "planned_start", "planned_end", "total_distance_m",
--     "total_duration_s", "polyline",
--     "stops": [ { "stop_id", "sequence", "planned_arrival", "planned_departure",
--                  "travel_distance_m", "travel_duration_s" } ] }
-- Each route's stops must be exactly the route's current stops, numbered
-- 1..n, with locked stops at the sequence they already have.
--
-- Returns { "applied": [route_id], "skipped": [ { "route_id", "reason" } ] }.
-- Reasons: not_found (no such route on the run's date in this org),
-- not_editable (status is not draft or optimized), no_stops, changed (the
-- route's stops are not the ones the solver saw), locked_moved (a locked
-- stop would change position). A skipped route is left exactly as it was.
--
-- Every route is locked (in id order) before it is read or written, so it
-- serializes with the Route Builder functions, which lock the same row.
-- sequence is deferrable initially deferred, so renumbering needs no
-- temporary values. The date guard trigger fires only when a stop's visit or
-- route changes, which this function never does.
--
-- The run becomes `succeeded` (error carries a note when routes were
-- skipped), or `failed` when routes were sent and none could be applied.
--
-- security invoker, execute for service_role only: it runs as the service
-- role (RLS bypassed), so access control is the grant. The trusted runner
-- (src/server/trusted/optimization-runner.ts) checks the caller's active
-- office membership in this organization before it calls this, and the
-- function scopes every statement to p_organization_id.
create function public.apply_optimization_results(
  p_organization_id uuid,
  p_run_id uuid,
  p_routes jsonb,
  p_unassigned uuid[] default '{}'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_run public.optimization_runs;
  v_item jsonb;
  v_route public.routes;
  v_applied uuid[] := '{}';
  v_skipped jsonb := '[]'::jsonb;
  v_cur uuid[];
  v_new uuid[];
  v_n integer;
  v_reason text;
  v_failed boolean;
begin
  if p_organization_id is null or p_run_id is null or jsonb_typeof(p_routes) is distinct from 'array' then
    raise exception 'organization, run and routes are required' using errcode = '22023';
  end if;

  select * into v_run
  from public.optimization_runs
  where organization_id = p_organization_id and id = p_run_id
  for update;
  if not found then
    raise exception 'optimization run not found' using errcode = 'P0002';
  end if;
  if v_run.status not in ('queued', 'running') then
    raise exception 'that optimization run has already finished' using errcode = '55000';
  end if;

  for v_item in
    select e from jsonb_array_elements(p_routes) e order by e ->> 'route_id'
  loop
    v_reason := null;

    select * into v_route
    from public.routes r
    where r.organization_id = p_organization_id
      and r.id = (v_item ->> 'route_id')::uuid
      and r.route_date = v_run.route_date
    for update;

    if not found then
      v_reason := 'not_found';
    elsif v_route.status not in ('draft', 'optimized') then
      v_reason := 'not_editable';
    else
      select array_agg(rs.id order by rs.id) into v_cur
      from public.route_stops rs
      where rs.organization_id = p_organization_id and rs.route_id = v_route.id;
      select array_agg((s ->> 'stop_id')::uuid order by (s ->> 'stop_id')::uuid) into v_new
      from jsonb_array_elements(v_item -> 'stops') s;

      if v_cur is null then
        v_reason := 'no_stops';
      elsif v_cur is distinct from v_new then
        v_reason := 'changed';
      else
        v_n := cardinality(v_cur);
        if (
          select count(distinct (s ->> 'sequence')::integer) <> v_n
              or min((s ->> 'sequence')::integer) <> 1
              or max((s ->> 'sequence')::integer) <> v_n
          from jsonb_array_elements(v_item -> 'stops') s
        ) then
          raise exception 'stop sequences must be 1..n' using errcode = '22023';
        end if;

        if exists (
          select 1
          from public.route_stops rs
          join jsonb_to_recordset(v_item -> 'stops') as x(stop_id uuid, sequence integer)
            on x.stop_id = rs.id
          where rs.organization_id = p_organization_id and rs.route_id = v_route.id
            and rs.is_locked and rs.sequence <> x.sequence
        ) then
          v_reason := 'locked_moved';
        end if;
      end if;
    end if;

    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_object('route_id', v_item ->> 'route_id', 'reason', v_reason);
      continue;
    end if;

    update public.route_stops rs
    set sequence = x.sequence,
        planned_arrival = x.planned_arrival,
        planned_departure = x.planned_departure,
        travel_distance_m = x.travel_distance_m,
        travel_duration_s = x.travel_duration_s
    from jsonb_to_recordset(v_item -> 'stops') as x(
      stop_id uuid, sequence integer, planned_arrival timestamptz, planned_departure timestamptz,
      travel_distance_m integer, travel_duration_s integer
    )
    where rs.organization_id = p_organization_id and rs.route_id = v_route.id and rs.id = x.stop_id;

    update public.routes r
    set status = 'optimized',
        planned_start = coalesce((v_item ->> 'planned_start')::timestamptz, r.planned_start),
        planned_end = (v_item ->> 'planned_end')::timestamptz,
        total_distance_m = (v_item ->> 'total_distance_m')::integer,
        total_duration_s = (v_item ->> 'total_duration_s')::integer,
        polyline = nullif(v_item ->> 'polyline', ''),
        optimized_stop_count = v_n,
        optimization_run_id = p_run_id
    where r.organization_id = p_organization_id and r.id = v_route.id;

    v_applied := v_applied || v_route.id;
  end loop;

  v_failed := cardinality(v_applied) = 0 and jsonb_array_length(v_skipped) > 0;

  update public.optimization_runs
  set status = case when v_failed then 'failed'::public.optimization_status else 'succeeded'::public.optimization_status end,
      finished_at = now(),
      unassigned_visit_ids = coalesce(p_unassigned, '{}'),
      error = case
        when v_failed then 'Every route changed while the optimizer was working. Run it again.'
        when jsonb_array_length(v_skipped) > 0 then
          jsonb_array_length(v_skipped)::text || ' route(s) changed while the optimizer was working and were left as they were.'
        else null
      end
  where organization_id = p_organization_id and id = p_run_id;

  return jsonb_build_object('applied', to_jsonb(v_applied), 'skipped', v_skipped);
end;
$$;

comment on function public.apply_optimization_results(uuid, uuid, jsonb, uuid[]) is
  'Writes an optimizer result back to routes and route_stops in one transaction and finishes the run. service_role only; the trusted runner checks the caller first.';

revoke execute on function public.apply_optimization_results(uuid, uuid, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.apply_optimization_results(uuid, uuid, jsonb, uuid[]) to service_role;

------------------------------------------------------------------------------
-- schedule_approved_request
------------------------------------------------------------------------------

-- Turns an approved request's one-time quote into a job with its visit on
-- p_date, at an active property of the quote's client or at a new one built
-- from p_address. Office staff only. Calling it again after the quote has
-- converted returns the job and visit it made.
create function public.schedule_approved_request(
  p_organization_id uuid,
  p_request_id uuid,
  p_quote_id uuid,
  p_date date,
  p_duration integer,
  p_property_id uuid default null,
  p_address jsonb default null,
  p_window_start time default null,
  p_window_minutes integer default null
)
returns table (job_id uuid, visit_id uuid, scheduled_date date)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q public.quotes;
  r public.requests;
  property uuid;
  created_job uuid;
begin
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  select * into q from public.quotes
  where organization_id = p_organization_id and id = p_quote_id and request_id = p_request_id
  for update;
  if not found then
    raise exception 'Quote not found for this request' using errcode = 'P0002';
  end if;

  select * into r from public.requests
  where organization_id = p_organization_id and id = p_request_id
  for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  if q.status = 'converted' then
    return query select j.id, v.id, v.scheduled_date
    from public.jobs j
    left join public.visits v
      on v.organization_id = j.organization_id and v.job_id = j.id
    where j.organization_id = p_organization_id and j.quote_id = q.id;
    if found then
      return;
    end if;
  end if;

  if q.status <> 'approved' or r.status <> 'approved' or q.client_id is null then
    raise exception 'This request is no longer ready to schedule' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.quote_line_items l
    where l.organization_id = p_organization_id and l.quote_id = q.id
      and (not l.is_optional or l.is_selected) and l.frequency <> 'one_time'
  ) then
    raise exception 'This quote includes recurring work. Only one-time visits can be scheduled here.'
      using errcode = '23514';
  end if;

  if p_date is null or not pg_catalog.isfinite(p_date)
    or p_duration is null or p_duration not between 1 and 1440
    or (p_window_start is null) <> (p_window_minutes is null)
    or p_window_minutes not between 1 and 1440
    or p_window_start >= time '24:00'
    or (p_property_id is null) = (p_address is null) then
    raise exception 'Choose a property and enter a valid date, duration and arrival window'
      using errcode = '23514';
  end if;

  if p_property_id is not null then
    select id into property from public.properties
    where organization_id = p_organization_id and id = p_property_id
      and client_id = q.client_id and archived_at is null
    for share;
    if not found then
      raise exception 'Choose an active property for this client' using errcode = '23514';
    end if;
  else
    if jsonb_typeof(p_address) <> 'object'
      or coalesce(length(trim(p_address->>'address_line1')), 0) not between 1 and 200
      or coalesce(length(trim(p_address->>'city')), 0) not between 1 and 100
      or coalesce(p_address->>'country', '') !~ '^[A-Z]{2}$'
      or length(p_address->>'address_line2') > 100
      or length(p_address->>'region') > 60
      or length(p_address->>'postal_code') > 20
      or ((p_address->>'latitude') is null) <> ((p_address->>'longitude') is null)
      or (p_address->>'latitude')::numeric not between -90 and 90
      or (p_address->>'longitude')::numeric not between -180 and 180 then
      raise exception 'Enter a valid service address' using errcode = '23514';
    end if;

    insert into public.properties
      (organization_id, client_id, address_line1, address_line2, city, region, postal_code, country,
       location, geocoded_at, geocode_source)
    values (
      p_organization_id, q.client_id, trim(p_address->>'address_line1'),
      nullif(trim(p_address->>'address_line2'), ''), trim(p_address->>'city'),
      nullif(trim(p_address->>'region'), ''), nullif(upper(trim(p_address->>'postal_code')), ''),
      p_address->>'country',
      case when p_address->>'latitude' is not null then
        extensions.st_setsrid(extensions.st_makepoint(
          (p_address->>'longitude')::double precision, (p_address->>'latitude')::double precision
        ), 4326)::extensions.geography
      end,
      case when p_address->>'latitude' is not null then now() end,
      case when p_address->>'latitude' is not null then 'geoapify' end
    )
    returning id into property;
  end if;

  insert into public.jobs
    (organization_id, client_id, property_id, quote_id, title, start_date,
     visit_duration_minutes, window_start, window_minutes)
  values (
    p_organization_id, q.client_id, property, q.id, q.title, p_date,
    p_duration, p_window_start, p_window_minutes
  )
  returning id into created_job;

  return query select created_job, v.id, v.scheduled_date
  from public.visits v
  where v.organization_id = p_organization_id and v.job_id = created_job;
end;
$$;

revoke execute on function public.schedule_approved_request(uuid, uuid, uuid, date, integer, uuid, jsonb, time, integer)
  from public, anon, service_role;
grant execute on function public.schedule_approved_request(uuid, uuid, uuid, date, integer, uuid, jsonb, time, integer)
  to authenticated;
