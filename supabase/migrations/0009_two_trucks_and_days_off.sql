-- 0009_two_trucks_and_days_off.sql
--
-- Brandon's second round, 2026-12-23: a second truck from 2 January 2027, so
-- two jobs at once, and closed on the big holidays. See
-- docs/DECISIONS.md#0028. src/core/schedule.ts mirrors the truck count.
--
-- Contains one DROP CONSTRAINT: the old rule allowed one job at a time and
-- cannot be loosened in place.

-- ---------------------------------------------------------------------------
-- 1. Days off
-- ---------------------------------------------------------------------------

create table public.closed_days (
  day date primary key,
  label text not null
);

comment on table public.closed_days is
  'Days Beezy does not work, besides Sundays. Customers cannot book them; staff can.';

alter table public.closed_days enable row level security;

create policy "signed-in people see days off" on public.closed_days
  for select to authenticated using (true);
create policy "staff manage days off" on public.closed_days
  for all to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));

insert into public.closed_days (day, label) values
  ('2026-12-25', 'Christmas Day'),
  ('2027-01-01', 'New Year''s Day'),
  ('2027-02-09', 'Mardi Gras'),
  ('2027-05-31', 'Memorial Day'),
  ('2027-07-04', 'Independence Day'),
  ('2027-09-06', 'Labor Day'),
  ('2027-11-25', 'Thanksgiving'),
  ('2027-12-25', 'Christmas Day'),
  ('2028-01-01', 'New Year''s Day'),
  ('2028-02-29', 'Mardi Gras'),
  ('2028-05-29', 'Memorial Day'),
  ('2028-07-04', 'Independence Day'),
  ('2028-09-04', 'Labor Day'),
  ('2028-11-23', 'Thanksgiving'),
  ('2028-12-25', 'Christmas Day'),
  ('2029-01-01', 'New Year''s Day'),
  ('2029-02-13', 'Mardi Gras'),
  ('2029-05-28', 'Memorial Day'),
  ('2029-07-04', 'Independence Day'),
  ('2029-09-03', 'Labor Day'),
  ('2029-11-22', 'Thanksgiving'),
  ('2029-12-25', 'Christmas Day'),
  ('2030-01-01', 'New Year''s Day'),
  ('2030-03-05', 'Mardi Gras'),
  ('2030-05-27', 'Memorial Day'),
  ('2030-07-04', 'Independence Day'),
  ('2030-09-02', 'Labor Day'),
  ('2030-11-28', 'Thanksgiving'),
  ('2030-12-25', 'Christmas Day');

-- ---------------------------------------------------------------------------
-- 2. Which truck a booking is on
-- ---------------------------------------------------------------------------

create function private.trucks_on(day date)
returns integer
language sql
immutable
set search_path = ''
as $$ select case when day >= date '2027-01-02' then 2 else 1 end $$;

revoke execute on function private.trucks_on(date) from public;

alter table public.bookings
  add column truck integer not null default 1 check (truck > 0);

comment on column public.bookings.truck is
  'Which truck holds this time. Assigned by trigger: the first one free.';

-- The rule is now per truck, so a third truck needs only trucks_on().
alter table public.bookings add constraint bookings_truck_no_overlap
  exclude using gist (int4range(truck, truck, '[]') with &&, holds with &&)
  where (status in ('requested', 'confirmed', 'en_route', 'in_progress'));
alter table public.bookings drop constraint bookings_no_overlap;

-- 0007's trigger function, now also choosing the truck. Security definer,
-- because a customer cannot see the bookings it has to look around.
create or replace function private.set_booking_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.holds := tstzrange(
    new.scheduled_at,
    new.scheduled_at + make_interval(mins => new.duration_minutes + 20)
  );

  if new.status in ('requested', 'confirmed', 'en_route', 'in_progress') then
    -- One at a time, so two people booking the same moment are not both given
    -- truck 1 while truck 2 stands free. The constraint is still the guard.
    perform pg_advisory_xact_lock(hashtext('beezy.trucks'));

    -- Stays on its truck if it can. With none free it lands on truck 1 and
    -- the constraint turns it away.
    new.truck := coalesce((
      select t
      from generate_series(
        1, private.trucks_on((new.scheduled_at at time zone 'America/Chicago')::date)
      ) as t
      where not exists (
        select 1 from public.bookings b
        where b.id <> new.id
          and b.truck = t
          and b.status in ('requested', 'confirmed', 'en_route', 'in_progress')
          and b.holds && new.holds
      )
      order by (tg_op = 'UPDATE' and t = new.truck) desc, t
      limit 1
    ), 1);
  end if;
  return new;
end;
$$;

revoke all on function private.set_booking_hold() from public;

-- ---------------------------------------------------------------------------
-- 3. Busy times, per truck
-- ---------------------------------------------------------------------------

-- Beside busy_times rather than replacing it: installed copies of the app
-- still call that one, and reading every booking as a full stop is safe.
create function private.truck_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz, truck integer)
language sql
stable
security definer
set search_path = ''
as $$
  select b.scheduled_at, b.scheduled_at + make_interval(mins => b.duration_minutes), b.truck
  from public.bookings b
  where b.status in ('requested', 'confirmed', 'en_route', 'in_progress')
    and b.holds && tstzrange(range_start, least(range_end, range_start + interval '60 days'))
  order by b.scheduled_at;
$$;

revoke execute on function private.truck_times(timestamptz, timestamptz) from public;
grant execute on function private.truck_times(timestamptz, timestamptz) to authenticated;

create function public.truck_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz, truck integer)
language sql
stable
set search_path = ''
as $$ select * from private.truck_times(range_start, range_end) $$;

revoke execute on function public.truck_times(timestamptz, timestamptz) from public, anon;
grant execute on function public.truck_times(timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Customers cannot book a day off
-- ---------------------------------------------------------------------------

-- 0007's guard with the closed_days check added; the rest is unchanged.
create or replace function private.guard_booking_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  local_start timestamp;
  opens timestamp;
begin
  -- Staff, and the service role (edge functions, the dashboard), are trusted.
  if private.is_staff() or (select auth.uid()) is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'requested' then
      raise exception 'beezy: a new booking starts as requested' using errcode = '42501';
    end if;
    if new.final_cents is not null or new.square_booking_id is not null
       or new.anonymised_at is not null then
      raise exception 'beezy: those booking fields are set by Beezy' using errcode = '42501';
    end if;
    if new.scheduled_at <= now() then
      raise exception 'beezy: a booking must be in the future' using errcode = '23514';
    end if;

    -- Monday to Saturday, 7 to 5, New Orleans time. A job longer than the
    -- ten-hour day starts at opening and Beezy settles the finish.
    local_start := new.scheduled_at at time zone 'America/Chicago';
    opens := date_trunc('day', local_start) + interval '7 hours';
    if extract(dow from local_start) = 0
       or local_start < opens
       or (new.duration_minutes > 600 and local_start <> opens)
       or (new.duration_minutes <= 600
           and local_start + make_interval(mins => new.duration_minutes) > opens + interval '10 hours')
    then
      raise exception 'beezy: outside working hours' using errcode = '23514';
    end if;

    if exists (select 1 from public.closed_days c where c.day = local_start::date) then
      raise exception 'beezy: closed that day' using errcode = '23514';
    end if;

    if new.vehicle_id is not null and not exists (
      select 1 from public.vehicles v
      where v.id = new.vehicle_id and v.owner_id = (select auth.uid())
    ) then
      raise exception 'beezy: that vehicle is not in your garage' using errcode = '42501';
    end if;
    if exists (
      select 1 from unnest(new.service_ids) as s(id)
      where not exists (select 1 from public.services sv where sv.id = s.id and sv.active)
    ) then
      raise exception 'beezy: unknown or retired service' using errcode = '23503';
    end if;
    return new;
  end if;

  -- UPDATE by a customer: cancelling a booking that has not started, and
  -- nothing else. Every other column must come through unchanged.
  if new.status = 'cancelled'
     and old.status in ('requested', 'confirmed')
     and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at') then
    return new;
  end if;
  raise exception 'beezy: a booking can only be cancelled from the app' using errcode = '42501';
end;
$$;
