-- 0008_booking_emails.sql
--
-- Which status the customer was last emailed about, so each is sent once
-- however many times it is asked for. Written only by the booking-email edge
-- function. See docs/DECISIONS.md#0027.

alter table public.bookings add column emailed_status public.booking_status;

comment on column public.bookings.emailed_status is
  'Last status emailed to the customer. Set by the booking-email function.';

-- A new booking has never been emailed about, whatever the request says. A
-- customer who could set this would make the app tell Beezy they were
-- emailed when they were not. Customers cannot change it later either:
-- guard_booking_write() allows them only the status, and only to cancel.
create function private.clear_emailed_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.emailed_status := null;
  return new;
end;
$$;

revoke all on function private.clear_emailed_status() from public;

create trigger bookings_clear_emailed_status
  before insert on public.bookings
  for each row execute function private.clear_emailed_status();
