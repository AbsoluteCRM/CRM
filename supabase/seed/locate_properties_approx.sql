-- Approximate locations for Calgary properties that have none yet, so they
-- can be matched to service areas without a geocoding key.
--
-- Run in the Supabase SQL Editor (or psql) as the postgres user. Safe to run
-- again: it only touches properties with no location.
--
-- Each property is placed near its neighbourhood when the address names one
-- (Tuscany, Mahogany, Auburn Bay…), otherwise in the middle of its quadrant
-- (the NW / NE / SW / SE at the end of a Calgary street address), otherwise
-- in one of the four quadrants in turn. A small offset per property keeps
-- them from stacking on one point.
--
-- These are guesses, so they are saved as low confidence: geocode_source
-- 'approximate' and accuracy 'locality'. The client's profile shows them as
-- "Approximate". "Find location" or "Drop a pin" there replaces one with a
-- real point. Service areas are assigned automatically when a location is
-- set.

with centres(keyword, lon, lat) as (
  values
    ('tuscany', -114.2350, 51.1250),
    ('rocky ridge', -114.2150, 51.1450),
    ('royal oak', -114.2050, 51.1430),
    ('evanston', -114.1050, 51.1750),
    ('panorama', -114.0800, 51.1650),
    ('kensington', -114.0900, 51.0530),
    ('varsity', -114.1450, 51.0850),
    ('saddle ridge', -113.9500, 51.1300),
    ('skyview', -113.9600, 51.1600),
    ('bridgeland', -114.0400, 51.0530),
    ('aspen', -114.2100, 51.0450),
    ('signal hill', -114.1700, 51.0200),
    ('beltline', -114.0750, 51.0400),
    ('evergreen', -114.1100, 50.9200),
    ('auburn bay', -113.9600, 50.8950),
    ('mahogany', -113.9250, 50.8950),
    ('cranston', -113.9850, 50.8800),
    ('mckenzie', -114.0000, 50.9150),
    ('seton', -113.9500, 50.8750)
),
quadrants(quadrant, lon, lat) as (
  values
    ('NW', -114.1300, 51.1000),
    ('NE', -113.9800, 51.0900),
    ('SW', -114.1200, 50.9800),
    ('SE', -114.0000, 50.9500)
),
missing as (
  select p.id,
         lower(concat_ws(' ', p.address_line1, p.address_line2, p.name)) as text,
         upper(substring(p.address_line1 from '(?i)\m(NW|NE|SW|SE)\M')) as quadrant,
         row_number() over (partition by p.organization_id order by p.created_at, p.id) as n,
         -- A stable offset of up to about 600 m, so points don't overlap.
         ((abs(hashtext(p.id::text)) % 1000) / 1000.0 - 0.5) * 0.016 as dlon,
         ((abs(hashtext(reverse(p.id::text))) % 1000) / 1000.0 - 0.5) * 0.010 as dlat
  from public.properties p
  where p.location is null
    and p.archived_at is null
    and p.country = 'CA'
    and lower(trim(p.city)) = 'calgary'
),
placed as (
  select m.id,
         coalesce(c.lon, q.lon, f.lon) + m.dlon as lon,
         coalesce(c.lat, q.lat, f.lat) + m.dlat as lat
  from missing m
  left join lateral (
    select lon, lat from centres
    where m.text like '%' || keyword || '%'
    order by length(keyword) desc
    limit 1
  ) c on true
  left join quadrants q on q.quadrant = m.quadrant
  join quadrants f on f.quadrant = (array['NW', 'NE', 'SW', 'SE'])[1 + (m.n - 1) % 4]
)
update public.properties p
set location = extensions.st_setsrid(extensions.st_makepoint(placed.lon, placed.lat), 4326)::extensions.geography,
    geocoded_at = now(),
    geocode_source = 'approximate',
    geocode_accuracy = 'locality'
from placed
where p.id = placed.id;
