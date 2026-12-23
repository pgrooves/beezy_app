-- 0011_apple_calendar.sql
--
-- Beezy's Apple calendar, both ways. The calendar-sync edge function does the
-- talking; this is what it reads and writes, and how jobs on that calendar
-- take a truck. See docs/DECISIONS.md#0030.
--
-- Nothing here names a customer. Titles and notes on Beezy's calendar never
-- reach the database: only when a truck is out.

-- ---------------------------------------------------------------------------
-- 1. Tables. RLS on, and no policy unless one is written below: only the edge
--    function (service role) reads or writes them.
-- ---------------------------------------------------------------------------

create table public.calendar_blocks (
  id bigint generated always as identity primary key,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  truck integer not null check (truck > 0),
  holds tstzrange not null
);
create index calendar_blocks_holds on public.calendar_blocks using gist (holds);
comment on table public.calendar_blocks is
  'When a job on Beezy''s Apple calendar has a truck out. Replaced whole by each sync.';

-- No foreign key: when an account is deleted its booking goes, and this row
-- is how the sync knows there is an event left to remove.
create table public.calendar_pushes (
  booking_id uuid primary key,
  fingerprint text not null
);
comment on table public.calendar_pushes is
  'App bookings that are on Beezy''s calendar, with a hash of what was written.';

create table public.calendar_state (
  id boolean primary key default true check (id),
  started_at timestamptz,
  synced_at timestamptz,
  error text
);
insert into public.calendar_state default values;
comment on table public.calendar_state is 'One row: when the calendar last synced, and what went wrong.';

alter table public.calendar_blocks enable row level security;
alter table public.calendar_pushes enable row level security;
alter table public.calendar_state enable row level security;
revoke all on public.calendar_blocks, public.calendar_pushes, public.calendar_state from anon, authenticated;
grant select on public.calendar_state to authenticated;
grant all on public.calendar_blocks, public.calendar_pushes, public.calendar_state to service_role;

create policy "staff see whether the calendar is syncing" on public.calendar_state
  for select to authenticated using ((select private.is_staff()));

-- ---------------------------------------------------------------------------
-- 2. What the edge function asks for
-- ---------------------------------------------------------------------------

-- Bookings that belong on the calendar, and events whose booking is off.
create function public.calendar_work()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'status', b.status, 'startsAt', b.scheduled_at,
        'minutes', b.duration_minutes, 'vehicle', b.vehicle_label,
        'services', (select coalesce(jsonb_agg(s.name order by s.sort_order), '[]') from public.services s where s.id = any (b.service_ids)),
        'name', p.full_name, 'phone', p.phone,
        'line1', b.address_line1, 'line2', b.address_line2, 'city', b.city, 'postalCode', b.postal_code,
        'gateCode', b.gate_code, 'parking', b.parking_notes,
        'pushed', c.fingerprint
      ) order by b.scheduled_at)
      from public.bookings b
      left join public.profiles p on p.id = b.client_id
      left join public.calendar_pushes c on c.booking_id = b.id
      where b.status in ('requested', 'confirmed', 'en_route', 'in_progress')
        and b.scheduled_at > now() - interval '1 day'
    ), '[]'),
    'remove', coalesce((
      select jsonb_agg(c.booking_id)
      from public.calendar_pushes c
      left join public.bookings b on b.id = c.booking_id
      where b.id is null or b.status = 'cancelled' or b.anonymised_at is not null
    ), '[]')
  );
$$;

-- True when this caller should go to Apple now. At most once a minute, except
-- that a booking waiting to be written goes straight away unless the last
-- attempt failed. One caller wins: the row update is the lock.
create function public.claim_calendar_sync(waiting boolean)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.calendar_state
    set started_at = now()
    where started_at is null
       or started_at < now() - interval '1 minute'
       or (waiting and error is null)
    returning 1
  )
  select exists (select 1 from claimed);
$$;

-- Swaps in what is on the calendar now, giving each job the first free truck.
-- When Beezy has booked more jobs than trucks they all still count, on truck
-- 1: his calendar is the truth, and nothing here may refuse it.
create function public.replace_calendar_blocks(blocks jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  block record;
  held tstzrange;
begin
  perform pg_advisory_xact_lock(hashtext('beezy.trucks'));
  delete from public.calendar_blocks where true;
  for block in
    select x."startsAt" as starts_at, x."endsAt" as ends_at
    from jsonb_to_recordset(blocks) as x("startsAt" timestamptz, "endsAt" timestamptz)
    order by 1, 2
  loop
    held := tstzrange(block.starts_at, block.ends_at + interval '20 minutes');
    insert into public.calendar_blocks (starts_at, ends_at, holds, truck)
    values (block.starts_at, block.ends_at, held, coalesce(private.free_truck(held, null, null), 1));
  end loop;
  update public.calendar_state set synced_at = now(), error = null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Trucks: jobs on the calendar count like any other
-- ---------------------------------------------------------------------------

-- The first truck with nothing booked and nothing on the calendar, preferring
-- `keep`. Null when every truck is out.
create function private.free_truck(held tstzrange, booking uuid, keep integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select t
  from generate_series(
    1, private.trucks_on((lower(held) at time zone 'America/Chicago')::date)
  ) as t
  where not exists (
      select 1 from public.bookings b
      where b.id is distinct from booking and b.truck = t and b.holds && held
        and b.status in ('requested', 'confirmed', 'en_route', 'in_progress')
    )
    and not exists (
      select 1 from public.calendar_blocks c where c.truck = t and c.holds && held
    )
  order by (t = keep) desc nulls last, t
  limit 1;
$$;

revoke execute on function
  public.calendar_work(),
  public.claim_calendar_sync(boolean),
  public.replace_calendar_blocks(jsonb),
  private.free_truck(tstzrange, uuid, integer)
from public, anon, authenticated;
grant execute on function
  public.calendar_work(),
  public.claim_calendar_sync(boolean),
  public.replace_calendar_blocks(jsonb)
to service_role;

-- 0009's trigger function, now looking at the calendar too.
create or replace function private.set_booking_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  free integer;
begin
  new.holds := tstzrange(
    new.scheduled_at,
    new.scheduled_at + make_interval(mins => new.duration_minutes + 20)
  );

  if new.status in ('requested', 'confirmed', 'en_route', 'in_progress') then
    -- One at a time, so two people booking the same moment are not both given
    -- truck 1 while truck 2 stands free.
    perform pg_advisory_xact_lock(hashtext('beezy.trucks'));
    free := private.free_truck(new.holds, new.id, case when tg_op = 'UPDATE' then new.truck end);

    if free is not null then
      new.truck := free;
    elsif tg_op = 'INSERT' and not private.is_staff() and (select auth.uid()) is not null then
      -- The code the no-overlap constraint raises: the app handles them alike.
      raise exception 'beezy: no truck is free then' using errcode = '23P01';
    elsif tg_op = 'INSERT' then
      new.truck := 1;
    end if;
    -- Otherwise Beezy is confirming a job that now clashes with his own
    -- calendar. That is his to decide, so it stays where it is.
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Busy times include the calendar
-- ---------------------------------------------------------------------------

create or replace function private.truck_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz, truck integer)
language sql
stable
security definer
set search_path = ''
as $$
  with wanted as (
    select tstzrange(range_start, least(range_end, range_start + interval '60 days')) as r
  )
  select b.scheduled_at, b.scheduled_at + make_interval(mins => b.duration_minutes), b.truck
  from public.bookings b, wanted
  where b.status in ('requested', 'confirmed', 'en_route', 'in_progress') and b.holds && wanted.r
  union all
  select c.starts_at, c.ends_at, c.truck
  from public.calendar_blocks c, wanted
  where c.holds && wanted.r
  order by 1;
$$;

-- For installed copies of the app that have not updated (see 0009).
create or replace function private.busy_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$ select t.starts_at, t.ends_at from private.truck_times(range_start, range_end) t $$;
