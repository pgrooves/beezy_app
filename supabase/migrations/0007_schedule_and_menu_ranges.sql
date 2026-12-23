-- 0007_schedule_and_menu_ranges.sql
--
-- Beezy's real rules, as Brandon gave them on 2026-12-23: published price
-- ranges, working hours, and no two jobs on top of each other. See
-- docs/DECISIONS.md#0026. The app mirrors these in src/core/schedule.ts and
-- src/core/pricing.ts; the database is what enforces the schedule.
--
-- No DROP statements (see 0004): everything is additive or CREATE OR REPLACE.

-- ---------------------------------------------------------------------------
-- 1. The top of each published price range
-- ---------------------------------------------------------------------------

alter table public.services
  add column max_price_cents integer check (max_price_cents >= base_price_cents);

comment on column public.services.max_price_cents is
  'Top of the published range. Size and condition never price past it. Null: no published ceiling.';

update public.services set max_price_cents = 13000 where slug = 'express-wash';
update public.services set max_price_cents = 17000 where slug = 'luxe-wash';
update public.services set max_price_cents = 30000 where slug = 'beezy-wash';

-- ---------------------------------------------------------------------------
-- 2. A live booking holds its time, plus the 20-minute gap after it
-- ---------------------------------------------------------------------------

alter table public.bookings add column holds tstzrange;

comment on column public.bookings.holds is
  'Start to finish plus the travel gap. Set by trigger; live bookings may not overlap.';

create function private.set_booking_hold()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.holds := tstzrange(
    new.scheduled_at,
    new.scheduled_at + make_interval(mins => new.duration_minutes + 20)
  );
  return new;
end;
$$;

-- Fires after bookings_guard (alphabetical), so a client-sent value is
-- always overwritten.
create trigger bookings_hold
  before insert or update on public.bookings
  for each row execute function private.set_booking_hold();

update public.bookings set holds = tstzrange(
  scheduled_at, scheduled_at + make_interval(mins => duration_minutes + 20)
);
alter table public.bookings alter column holds set not null;

-- A constraint rather than a check in the trigger: two customers sending the
-- same slot at the same moment cannot both pass this. A request holds its
-- time too, so declining or cancelling is what frees it.
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (holds with &&)
  where (status in ('requested', 'confirmed', 'en_route', 'in_progress'));

-- ---------------------------------------------------------------------------
-- 3. What a customer may know about everyone else's bookings: when, only
-- ---------------------------------------------------------------------------

create function private.busy_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.scheduled_at, b.scheduled_at + make_interval(mins => b.duration_minutes)
  from public.bookings b
  where b.status in ('requested', 'confirmed', 'en_route', 'in_progress')
    and b.holds && tstzrange(range_start, least(range_end, range_start + interval '60 days'))
  order by b.scheduled_at;
$$;

revoke execute on function private.busy_times(timestamptz, timestamptz) from public;
grant execute on function private.busy_times(timestamptz, timestamptz) to authenticated;

-- PostgREST exposes only `public`; the privileged half stays in `private`
-- (DECISIONS.md#0005) and this wrapper runs as the caller.
create function public.busy_times(range_start timestamptz, range_end timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path = ''
as $$ select * from private.busy_times(range_start, range_end) $$;

revoke execute on function public.busy_times(timestamptz, timestamptz) from public, anon;
grant execute on function public.busy_times(timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Customers book inside working hours
-- ---------------------------------------------------------------------------

-- 0005's guard with the working-hours check added; the rest is unchanged.
-- Staff are still trusted, so Beezy can take a Sunday job if he wants one.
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
