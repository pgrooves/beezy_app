-- Policy tests. Run by supabase/tests/run.sh against a scratch database with
-- stub_supabase.sql and every migration applied. Any failed assertion raises
-- and the run exits non-zero (psql -v ON_ERROR_STOP=1).
--
-- Each block impersonates a role the way PostgREST does, inside a transaction
-- that is rolled back, so the blocks are independent.

\set QUIET on

-- ---------------------------------------------------------------------------
-- Fixtures: an invited customer, a second customer, and an owner
-- ---------------------------------------------------------------------------

insert into public.tester_allowlist (email) values
  ('cust@example.com'), ('other@example.com'), ('owner@example.com');

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'cust@example.com', '{"full_name":"Cust"}'),
  ('00000000-0000-0000-0000-00000000000b', 'Other@Example.com', '{}'),
  ('00000000-0000-0000-0000-00000000000c', 'owner@example.com', '{}');

update public.profiles set role = 'owner' where id = '00000000-0000-0000-0000-00000000000c';

insert into public.vehicles (owner_id, make, model) values
  ('00000000-0000-0000-0000-00000000000a', 'Porsche', 'Macan'),
  ('00000000-0000-0000-0000-00000000000b', 'Ford', 'F-150');

-- ---------------------------------------------------------------------------
-- Signup trigger
-- ---------------------------------------------------------------------------

do $$
begin
  assert (select count(*) from public.profiles) = 3, 'every auth user gets a profile';
  assert (select full_name from public.profiles where email = 'cust@example.com') = 'Cust',
    'full_name is copied from signup metadata';
end $$;

-- An address that is not invited cannot create an account at all.
do $$
begin
  begin
    insert into auth.users (email) values ('stranger@example.com');
    raise exception 'FAILED: uninvited signup was allowed';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
  end;
  assert not exists (select 1 from public.profiles where email = 'stranger@example.com'),
    'no profile left behind by a rejected signup';
end $$;

-- A null email (phone or anonymous sign-in) is not a way round the list.
do $$
begin
  begin
    insert into auth.users (email) values (null);
    raise exception 'FAILED: signup with no email was allowed';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
  end;
end $$;

-- The allowlist itself only accepts lower-case addresses.
do $$
begin
  begin
    insert into public.tester_allowlist (email) values ('Mixed@Example.com');
    raise exception 'FAILED: mixed-case allowlist entry accepted';
  exception when check_violation then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Role escalation (the hole 0004 closes)
-- ---------------------------------------------------------------------------

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  begin
    update public.profiles set role = 'owner' where id = auth.uid();
    raise exception 'FAILED: a customer promoted themselves';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  begin
    update public.profiles set deleted_at = now() where id = auth.uid();
    raise exception 'FAILED: a customer wrote deleted_at';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set email = 'x@example.com' where id = auth.uid();
    raise exception 'FAILED: a customer rewrote their profile email';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- The owner cannot change roles from the client either — that is an edge
-- function's job, with the service role.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  begin
    update public.profiles set role = 'admin' where email = 'cust@example.com';
    raise exception 'FAILED: role changed from the client';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- What a customer *can* do
-- ---------------------------------------------------------------------------

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare n int;
begin
  update public.profiles set full_name = 'Cust B', phone = '5045550100', gallery_consent = true
    where id = auth.uid();
  get diagnostics n = row_count;
  assert n = 1, 'customer can edit their own name, phone and consent';

  -- Someone else's row: RLS filters it out, so the update touches nothing.
  update public.profiles set full_name = 'hijacked'
    where id = '00000000-0000-0000-0000-00000000000b';
  get diagnostics n = row_count;
  assert n = 0, 'customer cannot edit another profile';

  assert (select count(*) from public.profiles) = 1, 'customer sees only their own profile';
  assert (select count(*) from public.vehicles) = 1, 'customer sees only their own vehicles';
  assert (select count(*) from public.tester_allowlist) = 0, 'customer cannot read the allowlist';

  begin
    insert into public.vehicles (owner_id, make, model)
      values ('00000000-0000-0000-0000-00000000000b', 'Fake', 'Car');
    raise exception 'FAILED: customer added a vehicle to someone else''s garage';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
declare n int;
begin
  assert (select count(*) from public.profiles) = 3, 'staff read every profile';
  assert (select count(*) from public.vehicles) = 2, 'staff read every vehicle';

  update public.profiles set phone = '5045550199' where email = 'cust@example.com';
  get diagnostics n = row_count;
  assert n = 1, 'staff can correct a customer''s details';

  insert into public.tester_allowlist (email) values ('new@example.com');
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- Signed out
-- ---------------------------------------------------------------------------

begin;
set local role anon;
do $$
begin
  assert (select count(*) from public.services) = 6, 'the service menu is public';
  assert (select count(*) from public.profiles) = 0, 'anon reads no profiles';
  assert (select count(*) from public.vehicles) = 0, 'anon reads no vehicles';
  begin
    update public.profiles set full_name = 'x';
    raise exception 'FAILED: anon holds update on profiles';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- Account deletion cascades
-- ---------------------------------------------------------------------------

begin;
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  assert not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
    'deleting the auth user deletes the profile';
  assert (select count(*) from public.vehicles) = 1, 'and their vehicles, and nobody else''s';
end $$;
rollback;

-- ===========================================================================
-- 0005: invites with roles, bookings, photos, storage, anonymisation
-- ===========================================================================

-- An invite's role is applied at signup.
insert into public.tester_allowlist (email, role) values ('tech@example.com', 'tech');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000d', 'TECH@example.com');
do $$
begin
  assert (select role from public.profiles where id = '00000000-0000-0000-0000-00000000000d') = 'tech',
    'invite role applied at signup, matched case-insensitively';
  assert (select role from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 'customer',
    'default invite is customer';
end $$;

-- Only the owner invites staff. An admin inviting an owner is the 0004 hole again.
insert into public.tester_allowlist (email) values ('admin@example.com');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000e', 'admin@example.com');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000e';

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000e';
do $$
begin
  insert into public.tester_allowlist (email, role) values ('newtech@example.com', 'tech');
  begin
    insert into public.tester_allowlist (email, role) values ('sneaky@example.com', 'owner');
    raise exception 'FAILED: an admin invited an owner';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  insert into public.tester_allowlist (email, role) values ('brandon@example.com', 'owner');
end $$;
rollback;

-- Service menu copy moved into the database.
do $$
begin
  assert (select cardinality(includes) from public.services where slug = 'express-wash') = 6,
    'service includes seeded';
end $$;

-- A New Orleans wall-clock time on a working day at least `days` ahead, so
-- the suite passes whatever day and hour it runs. Sunday moves to Monday.
create function public.test_slot(days int, at time) returns timestamptz
language sql stable as $$
  select ((d + case when extract(dow from d) = 0 then 1 else 0 end) + at) at time zone 'America/Chicago'
  from (select (now() at time zone 'America/Chicago')::date + days as d) x
$$;

-- Fixtures for bookings.
create temp table ids as
  select
    (select id from public.vehicles where make = 'Porsche') as cust_vehicle,
    (select id from public.vehicles where make = 'Ford') as other_vehicle,
    (select id from public.services where slug = 'express-wash') as express;
grant select on ids to authenticated;

-- The slots below are counted from today, so the seeded holidays would make
-- some of them fail on some days of the year. Checked, then cleared.
do $$ begin
  assert (select count(*) from public.closed_days where day between '2027-01-01' and '2027-12-31') = 7,
    'seven days off are seeded for 2027';
  assert private.trucks_on('2027-01-01') = 1 and private.trucks_on('2027-01-02') = 2,
    'the second truck starts on 2 January 2027';
end $$;
delete from public.closed_days;
-- One truck until the two-truck tests, whatever today's date is.
create or replace function private.trucks_on(day date) returns integer
language sql immutable set search_path = '' as $$ select 1 $$;

-- A customer requests a booking for their own car.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare v uuid := (select cust_vehicle from ids); s uuid := (select express from ids); b uuid;
begin
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, city, postal_code, scheduled_at, duration_minutes, subtotal_cents, deposit_cents,
    emailed_status)
  values (auth.uid(), v, '2023 Porsche Macan', array[s], 'moderate',
    '1428 Napoleon Ave', 'New Orleans', '70115', public.test_slot(3, '09:00'), 180, 15000, 3000,
    'confirmed')
  returning id into b;
  assert (select status from public.bookings where id = b) = 'requested', 'starts requested';
  assert (select emailed_status from public.bookings where id = b) is null,
    'a customer cannot claim they were already emailed';

  begin
    update public.bookings set emailed_status = 'confirmed' where id = b;
    raise exception 'FAILED: customer marked their own booking as emailed';
  exception when insufficient_privilege then null;
  end;

  -- Cancel: allowed.
  update public.bookings set status = 'cancelled' where id = b;
  assert (select status from public.bookings where id = b) = 'cancelled', 'customer can cancel';
end $$;
rollback;

-- Everything a customer must not be able to do with a booking.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare v uuid := (select cust_vehicle from ids); ov uuid := (select other_vehicle from ids);
        s uuid := (select express from ids); b uuid;
begin
  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents, status)
    values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(1, '09:00'), 60, 1, 0, 'confirmed');
    raise exception 'FAILED: customer self-confirmed';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values ('00000000-0000-0000-0000-00000000000b', v, 'x', array[s], 'light', 'a',
      public.test_slot(1, '09:00'), 60, 1, 0);
    raise exception 'FAILED: customer booked for someone else';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), ov, 'x', array[s], 'light', 'a', public.test_slot(1, '09:00'), 60, 1, 0);
    raise exception 'FAILED: customer booked someone else''s car';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), v, 'x', array[gen_random_uuid()], 'light', 'a', public.test_slot(1, '09:00'), 60, 1, 0);
    raise exception 'FAILED: booked a service that does not exist';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), v, 'x', array[s], 'light', 'a', now() - interval '1 day', 60, 1, 0);
    raise exception 'FAILED: booked in the past';
  exception when check_violation then null;
  end;

  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
  values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(1, '09:00'), 60, 15000, 3000)
  returning id into b;

  begin
    update public.bookings set subtotal_cents = 1 where id = b;
    raise exception 'FAILED: customer repriced a booking';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.bookings set status = 'cancelled', subtotal_cents = 1 where id = b;
    raise exception 'FAILED: repriced while cancelling';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.bookings set status = 'confirmed' where id = b;
    raise exception 'FAILED: customer confirmed their own booking';
  exception when insufficient_privilege then null;
  end;

  begin
    delete from public.bookings where id = b;
    raise exception 'FAILED: customer deleted a booking';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- 0007: working hours, no overlaps, and busy times that reveal nothing else
-- ---------------------------------------------------------------------------

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare
  v uuid := (select other_vehicle from ids); s uuid := (select express from ids);
  day date := (public.test_slot(10, '12:00') at time zone 'America/Chicago')::date;
  sunday date := day + (7 - extract(dow from day)::int);
  t record;
begin
  for t in
    select * from (values
      ('a Sunday',            sunday + time '09:00', 60),
      ('before opening',      day + time '06:30',    60),
      ('finishing after 5',   day + time '15:30',    120),
      ('a long job mid-day',  day + time '09:00',    700)
    ) as x(label, starts, mins)
  loop
    begin
      insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
        address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
      values (auth.uid(), v, 'x', array[s], 'light', 'a',
        t.starts at time zone 'America/Chicago', t.mins, 1, 0);
      raise exception 'FAILED: booked %', t.label;
    exception when check_violation then null;
    end;
  end loop;

  -- The edges are allowed: finishing at exactly 5, and a long job at opening.
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
  values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(10, '15:00'), 120, 1, 0),
         (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(14, '07:00'), 700, 1, 0);
end $$;
rollback;

begin;
-- Someone else's job, 10:00 to 12:00.
insert into public.bookings (client_id, vehicle_label, service_ids, condition, address_line1,
  scheduled_at, duration_minutes, subtotal_cents, deposit_cents, status)
values ('00000000-0000-0000-0000-00000000000a', 'x', array[(select express from ids)], 'light',
  'secret address', public.test_slot(20, '10:00'), 120, 1, 0, 'requested');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare
  v uuid := (select other_vehicle from ids); s uuid := (select express from ids);
  t time;
begin
  assert (select count(*) from public.busy_times(public.test_slot(20, '00:00'), public.test_slot(20, '23:00'))
          where starts_at = public.test_slot(20, '10:00') and ends_at = public.test_slot(20, '12:00')) = 1,
    'a customer can see when Beezy is busy';
  assert not exists (select 1 from public.bookings where address_line1 = 'secret address'),
    'but not the booking behind it';

  -- Overlapping, and touching without the 20-minute gap on either side.
  foreach t in array array['11:00', '12:10', '08:50']::time[] loop
    begin
      insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
        address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
      values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(20, t), 60, 1, 0);
      raise exception 'FAILED: double-booked at %', t;
    exception when exclusion_violation then null;
    end;
  end loop;

  -- A forged hold does not get round it.
  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents, holds)
    values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(20, '11:00'), 60, 1, 0, 'empty');
    raise exception 'FAILED: double-booked with a forged hold';
  exception when exclusion_violation then null;
  end;

  -- Exactly 20 minutes clear, both sides.
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
  values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(20, '08:40'), 60, 1, 0),
         (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(20, '12:20'), 60, 1, 0);
end $$;
reset role;
-- Declining or cancelling frees the time.
update public.bookings set status = 'cancelled' where address_line1 = 'secret address';
insert into public.bookings (vehicle_label, service_ids, condition, address_line1,
  scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
values ('x', array[(select express from ids)], 'light', 'a', public.test_slot(20, '10:00'), 120, 1, 0);
rollback;

-- 0009: two trucks, and days off
begin;
create or replace function private.trucks_on(day date) returns integer
language sql immutable set search_path = '' as $$ select 2 $$;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare
  v uuid := (select other_vehicle from ids); s uuid := (select express from ids);
begin
  -- Two at once, on different trucks, whatever truck the customer asks for.
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents, truck)
  values (auth.uid(), v, 'first', array[s], 'light', 'a', public.test_slot(21, '09:00'), 120, 1, 0, 9),
         (auth.uid(), v, 'second', array[s], 'light', 'a', public.test_slot(21, '09:00'), 120, 1, 0, 9);
  assert (select array_agg(truck order by truck) from public.bookings where vehicle_label in ('first', 'second'))
    = array[1, 2], 'one job on each truck';
  assert (select count(*) from public.truck_times(public.test_slot(21, '00:00'), public.test_slot(21, '23:00'))) = 2,
    'both trucks show as busy';

  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), v, 'third', array[s], 'light', 'a', public.test_slot(21, '10:00'), 60, 1, 0);
    raise exception 'FAILED: three jobs on two trucks';
  exception when exclusion_violation then null;
  end;

  -- Cancelling the first frees its truck for someone else.
  update public.bookings set status = 'cancelled' where vehicle_label = 'first';
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
  values (auth.uid(), v, 'third', array[s], 'light', 'a', public.test_slot(21, '10:00'), 60, 1, 0);
  assert (select truck from public.bookings where vehicle_label = 'third') = 1, 'the freed truck is reused';
end $$;
reset role;
set local request.jwt.claim.sub = '';
-- Confirming leaves a job on the truck it has, even with truck 1 free.
update public.bookings set status = 'cancelled' where vehicle_label = 'third';
update public.bookings set status = 'confirmed' where vehicle_label = 'second';
do $$ begin
  assert (select truck from public.bookings where vehicle_label = 'second') = 2, 'stays on its truck';
end $$;
rollback;

begin;
insert into public.closed_days values
  ((public.test_slot(22, '09:00') at time zone 'America/Chicago')::date, 'Day off');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare
  v uuid := (select other_vehicle from ids); s uuid := (select express from ids);
begin
  assert (select count(*) from public.closed_days) = 1, 'a customer can see days off';
  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(22, '09:00'), 60, 1, 0);
    raise exception 'FAILED: booked a day off';
  exception when check_violation then null;
  end;
  begin
    insert into public.closed_days values ('2030-06-01', 'x');
    raise exception 'FAILED: customer added a day off';
  exception when insufficient_privilege then null;
  end;
  delete from public.closed_days;
  assert (select count(*) from public.closed_days) = 1, 'nor remove one';
end $$;
rollback;

begin;
set local role anon;
do $$
begin
  begin
    perform * from public.busy_times(now(), now() + interval '1 day');
    raise exception 'FAILED: signed-out visitor read busy times';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.truck_times(now(), now() + interval '1 day');
    raise exception 'FAILED: signed-out visitor read truck times';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- 0011: Beezy's Apple calendar
begin;
create or replace function private.trucks_on(day date) returns integer
language sql immutable set search_path = '' as $$ select 2 $$;
set local role service_role;
-- Two jobs at 9, a third with no truck left for it, and a day-long one.
select public.replace_calendar_blocks(jsonb_build_array(
  jsonb_build_object('startsAt', public.test_slot(23, '09:00'), 'endsAt', public.test_slot(23, '11:00')),
  jsonb_build_object('startsAt', public.test_slot(23, '09:30'), 'endsAt', public.test_slot(23, '10:30')),
  jsonb_build_object('startsAt', public.test_slot(23, '09:45'), 'endsAt', public.test_slot(23, '10:15')),
  jsonb_build_object('startsAt', public.test_slot(24, '07:00'), 'endsAt', public.test_slot(24, '17:00'))));
do $$ begin
  assert (select array_agg(truck order by starts_at) from public.calendar_blocks) = array[1, 2, 1, 1],
    'each job takes a free truck, and one too many is still kept';
  assert (select synced_at is not null and error is null from public.calendar_state), 'the sync is recorded';
end $$;
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare
  v uuid := (select other_vehicle from ids); s uuid := (select express from ids);
begin
  assert (select count(*) from public.truck_times(public.test_slot(23, '00:00'), public.test_slot(23, '23:00'))) = 3,
    'calendar jobs show as busy';
  assert (select count(*) from public.busy_times(public.test_slot(23, '00:00'), public.test_slot(23, '23:00'))) = 3,
    'and to older copies of the app';
  begin
    insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
      address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
    values (auth.uid(), v, 'x', array[s], 'light', 'a', public.test_slot(23, '10:00'), 60, 1, 0);
    raise exception 'FAILED: booked over jobs on the calendar';
  exception when exclusion_violation then null;
  end;
  -- One truck is out all day; the other is not.
  insert into public.bookings (client_id, vehicle_id, vehicle_label, service_ids, condition,
    address_line1, scheduled_at, duration_minutes, subtotal_cents, deposit_cents)
  values (auth.uid(), v, 'beside', array[s], 'light', 'a', public.test_slot(24, '10:00'), 60, 1, 0);
  assert (select truck from public.bookings where vehicle_label = 'beside') = 2, 'takes the truck that is free';

  -- None of it is a customer's to read or run.
  assert (select count(*) from public.calendar_state) = 0, 'a customer sees nothing of the sync';
  begin
    perform 1 from public.calendar_blocks;
    raise exception 'FAILED: customer read calendar blocks';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.calendar_pushes;
    raise exception 'FAILED: customer read calendar pushes';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.calendar_work();
    raise exception 'FAILED: customer read every booking through calendar_work';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.replace_calendar_blocks('[]');
    raise exception 'FAILED: customer cleared the calendar';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.claim_calendar_sync(true);
    raise exception 'FAILED: customer claimed a sync';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.calendar_state set error = 'x';
    raise exception 'FAILED: customer wrote the sync state';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert (select count(*) from public.calendar_state) = 1, 'staff see how the sync is doing';
end $$;
reset role;

-- A job lands on his calendar over a booking that is already in: he can still
-- confirm it, and still call it off.
set local role service_role;
set local request.jwt.claim.sub = '';
select public.replace_calendar_blocks(jsonb_build_array(
  jsonb_build_object('startsAt', public.test_slot(24, '09:00'), 'endsAt', public.test_slot(24, '12:00')),
  jsonb_build_object('startsAt', public.test_slot(24, '09:00'), 'endsAt', public.test_slot(24, '12:00'))));
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
update public.bookings set status = 'confirmed' where vehicle_label = 'beside';
do $$ begin
  assert (select status = 'confirmed' and truck = 2 from public.bookings where vehicle_label = 'beside'),
    'confirming over a calendar clash is allowed';
end $$;
reset role;

-- What the sync is told to write, and to take off.
set local role service_role;
set local request.jwt.claim.sub = '';
do $$
declare
  b uuid := (select id from public.bookings where vehicle_label = 'beside');
  work jsonb;
begin
  work := public.calendar_work();
  assert jsonb_array_length(work -> 'bookings') = 1 and work -> 'bookings' -> 0 ->> 'id' = b::text, 'the booking is wanted';
  assert work -> 'bookings' -> 0 -> 'services' = '["Express Wash"]', 'by name';
  assert work -> 'bookings' -> 0 ->> 'pushed' is null, 'and is not there yet';
  insert into public.calendar_pushes values (b, 'abc'), (gen_random_uuid(), 'gone');
  assert public.calendar_work() -> 'bookings' -> 0 ->> 'pushed' = 'abc', 'now it is';
  assert jsonb_array_length(public.calendar_work() -> 'remove') = 1, 'a deleted booking is taken off';
  update public.bookings set status = 'cancelled' where id = b;
  assert jsonb_array_length(public.calendar_work() -> 'remove') = 2, 'so is a cancelled one';

  -- Once a minute, sooner if something is waiting, unless Apple just failed.
  update public.calendar_state set started_at = null, error = null;
  assert public.claim_calendar_sync(false), 'first call goes';
  assert not public.claim_calendar_sync(false), 'the next waits';
  assert public.claim_calendar_sync(true), 'unless a booking is waiting';
  update public.calendar_state set error = 'sign_in';
  assert not public.claim_calendar_sync(true), 'which does not hammer a broken sign-in';
end $$;
rollback;

-- Staff see every booking and move it along; customers see only their own.
insert into public.bookings (id, client_id, vehicle_id, vehicle_label, service_ids, condition,
  address_line1, city, postal_code, gate_code, scheduled_at, duration_minutes, subtotal_cents,
  deposit_cents, status)
values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000a',
   (select cust_vehicle from ids), '2023 Porsche Macan', array[(select express from ids)], 'moderate',
   '1428 Napoleon Ave', 'New Orleans', '70115', '1234', now() - interval '30 days', 180, 15000, 3000, 'paid'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000000a',
   (select cust_vehicle from ids), '2023 Porsche Macan', array[(select express from ids)], 'moderate',
   '1428 Napoleon Ave', 'New Orleans', '70115', null, now() + interval '5 days', 180, 15000, 3000, 'confirmed'),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-00000000000b',
   (select other_vehicle from ids), 'Ford F-150', array[(select express from ids)], 'light',
   '1 Canal St', 'New Orleans', '70130', null, now() + interval '6 days', 120, 12000, 2400, 'requested');

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  assert (select count(*) from public.bookings) = 2, 'customer sees only their own bookings';
end $$;
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  assert (select count(*) from public.bookings) = 3, 'staff see every booking';
  update public.bookings set status = 'confirmed' where id = '00000000-0000-0000-0000-0000000000b3';
  assert (select status from public.bookings where id = '00000000-0000-0000-0000-0000000000b3') = 'confirmed',
    'staff confirm a request';
end $$;
rollback;

begin;
set local role anon;
do $$
begin
  assert (select count(*) from public.bookings) = 0, 'anon reads no bookings';
  assert (select count(*) from public.photos) = 0, 'anon reads no photos';
end $$;
rollback;

-- Photos and the bucket.
insert into storage.objects (bucket_id, name, owner) values
  ('photos', '00000000-0000-0000-0000-00000000000b/x/other.jpg', '00000000-0000-0000-0000-00000000000b');

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare me text := '00000000-0000-0000-0000-00000000000a';
begin
  insert into storage.objects (bucket_id, name) values ('photos', me || '/b2/exterior.jpg');
  begin
    insert into storage.objects (bucket_id, name)
      values ('photos', '00000000-0000-0000-0000-00000000000b/b3/planted.jpg');
    raise exception 'FAILED: uploaded into someone else''s folder';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from storage.objects) = 1, 'customer sees only their own folder';

  insert into public.photos (owner_id, booking_id, kind, slot, storage_path)
    values (auth.uid(), '00000000-0000-0000-0000-0000000000b2', 'condition', 'exterior',
            me || '/b2/exterior.jpg');

  begin
    insert into public.photos (owner_id, booking_id, kind, storage_path)
      values (auth.uid(), '00000000-0000-0000-0000-0000000000b3', 'condition', me || '/b3/x.jpg');
    raise exception 'FAILED: attached a photo to someone else''s booking';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.photos (owner_id, booking_id, kind, storage_path, published)
      values (auth.uid(), '00000000-0000-0000-0000-0000000000b2', 'condition', me || '/b2/y.jpg', true);
    raise exception 'FAILED: customer published to the gallery directly';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.photos (owner_id, booking_id, kind, storage_path)
      values (auth.uid(), '00000000-0000-0000-0000-0000000000b2', 'after', me || '/b2/z.jpg');
    raise exception 'FAILED: customer added an after photo';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- Deleting the account: completed work kept without the person; the rest goes.
insert into public.photos (owner_id, booking_id, kind, storage_path)
  values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000b2',
          'condition', '00000000-0000-0000-0000-00000000000a/b2/exterior.jpg');

begin;
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
do $$
declare kept public.bookings;
begin
  select * into kept from public.bookings where id = '00000000-0000-0000-0000-0000000000b1';
  assert kept.id is not null, 'paid booking survives deletion';
  assert kept.client_id is null and kept.vehicle_id is null, 'unlinked from the person and the car';
  assert kept.address_line1 is null and kept.gate_code is null, 'address and gate code cleared';
  assert kept.vehicle_label = 'Vehicle', 'vehicle description cleared';
  assert kept.anonymised_at is not null, 'marked anonymised';
  assert kept.subtotal_cents = 15000 and kept.postal_code = '70115', 'the financial record is intact';
  assert not exists (select 1 from public.bookings where id = '00000000-0000-0000-0000-0000000000b2'),
    'an upcoming booking that never happened is deleted';
  assert not exists (select 1 from public.photos where owner_id = '00000000-0000-0000-0000-00000000000a'),
    'their photos go with them';
  assert exists (select 1 from public.bookings where id = '00000000-0000-0000-0000-0000000000b3'),
    'nobody else''s booking is touched';
end $$;
rollback;

\echo 'rls: all assertions passed'
