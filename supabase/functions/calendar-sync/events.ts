// Calendar events in and out, as text. Pure, so it is tested in Node.
//
// In: when a truck is out, and nothing else. Titles, names and notes on
// Beezy's calendar are read past, never returned (docs/DECISIONS.md#0030).
// Out: one event per app booking, with what the crew needs and no prices,
// because the calendar is shared with them.

import ICAL from 'ical.js';

export interface CalendarBooking {
  id: string;
  status: string;
  startsAt: string;
  minutes: number;
  vehicle: string;
  services: string[];
  name: string | null;
  phone: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  postalCode: string | null;
  gateCode: string | null;
  parking: string | null;
}

export interface CalendarTime {
  startsAt: string;
  endsAt: string;
  /** Set when this is an event the app wrote. */
  bookingId: string | null;
}

const UID_PREFIX = 'beezy-';
export const eventFile = (bookingId: string) => `${UID_PREFIX}${bookingId}.ics`;

// Beezy's working day, as in src/core/schedule.ts: what an all-day job fills.
const OPEN_HOUR = 7;
const CLOSE_HOUR = 17;
const DAY = 86_400_000;
/** Far more than any real calendar repeats in the window; stops a runaway rule. */
const MAX_REPEATS = 5000;

const chicago = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});

/** The instant a New Orleans wall-clock time happens. */
function newOrleans(year: number, month: number, day: number, hour: number, minute = 0): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  const shift = (at: number) => {
    const p = Object.fromEntries(chicago.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - at;
  };
  const guess = wanted - shift(wanted);
  return new Date(wanted - shift(guess));
}

function instant(time: ICAL.Time): Date {
  // No zone given means wherever Beezy is.
  if (time.zone === ICAL.Timezone.localTimezone) {
    return newOrleans(time.year, time.month, time.day, time.hour, time.minute);
  }
  return new Date(time.toUnixTime() * 1000);
}

/** One stretch for a timed event; the working day, each day, for an all-day one. */
function stretches(start: ICAL.Time, end: ICAL.Time): { start: Date; end: Date }[] {
  if (!start.isDate) return [{ start: instant(start), end: instant(end) }];
  const first = Date.UTC(start.year, start.month - 1, start.day);
  const last = Math.max(first + DAY, Date.UTC(end.year, end.month - 1, end.day));
  const days = [];
  for (let at = first; at < last; at += DAY) {
    const d = new Date(at);
    const on = (hour: number) => newOrleans(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour);
    days.push({ start: on(OPEN_HOUR), end: on(CLOSE_HOUR) });
  }
  return days;
}

/** Every time an event in this file happens between two moments, repeats included. */
export function readTimes(ics: string, from: Date, to: Date): CalendarTime[] {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  for (const zone of calendar.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);

  const all = calendar.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c));
  const changed = all.filter((e) => e.isRecurrenceException());
  const times: CalendarTime[] = [];

  const add = (item: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    const c = item.component;
    if (c.getFirstPropertyValue('status') === 'CANCELLED') return;
    // Marked "Free" in Apple Calendar: a note, not a job.
    if (c.getFirstPropertyValue('transp') === 'TRANSPARENT') return;
    const uid = item.uid ?? '';
    for (const s of stretches(start, end)) {
      if (s.end <= s.start || s.end <= from || s.start >= to) continue;
      times.push({
        startsAt: s.start.toISOString(),
        endsAt: s.end.toISOString(),
        bookingId: uid.startsWith(UID_PREFIX) ? uid.slice(UID_PREFIX.length) : null,
      });
    }
  };

  // One visit of a repeating job that was moved or cancelled on its own. Added
  // from the change itself, so a visit moved into the window is never missed.
  for (const change of changed) add(change, change.startDate, change.endDate);
  const isChanged = (uid: string, at: ICAL.Time) =>
    changed.some((c) => c.uid === uid && c.recurrenceId.toUnixTime() === at.toUnixTime());

  for (const event of all) {
    if (event.isRecurrenceException()) continue;
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate);
      continue;
    }
    const repeats = event.iterator();
    for (let i = 0, next = repeats.next(); next && i < MAX_REPEATS; i++, next = repeats.next()) {
      if (instant(next) >= to) break;
      if (isChanged(event.uid, next)) continue;
      const end = next.clone();
      end.addDuration(event.duration);
      add(event, next, end);
    }
  }
  return times;
}

/** The event for one app booking. No timestamp of its own, so equal means unchanged. */
export function writeEvent(b: CalendarBooking): string {
  const calendar = new ICAL.Component('vcalendar');
  calendar.updatePropertyWithValue('version', '2.0');
  calendar.updatePropertyWithValue('prodid', '-//Beezy Luxury Detailing//App//EN');
  const event = new ICAL.Component('vevent');
  calendar.addSubcomponent(event);

  const starts = new Date(b.startsAt);
  const ends = new Date(starts.getTime() + b.minutes * 60_000);
  const requested = b.status === 'requested';
  const job = `${b.services.join(' + ') || 'Detail'} · ${b.name || 'Customer'}`;

  event.updatePropertyWithValue('uid', `${UID_PREFIX}${b.id}`);
  event.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(starts, true));
  event.updatePropertyWithValue('dtstart', ICAL.Time.fromJSDate(starts, true));
  event.updatePropertyWithValue('dtend', ICAL.Time.fromJSDate(ends, true));
  event.updatePropertyWithValue('summary', requested ? `REQUEST: ${job}` : job);
  event.updatePropertyWithValue('status', requested ? 'TENTATIVE' : 'CONFIRMED');
  event.updatePropertyWithValue(
    'location',
    [b.line1, b.line2, [b.city, b.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', '),
  );
  event.updatePropertyWithValue(
    'description',
    [
      b.vehicle,
      b.phone && `Phone: ${b.phone}`,
      b.gateCode && `Gate code: ${b.gateCode}`,
      b.parking && `Parking: ${b.parking}`,
      requested ? 'Not confirmed yet. Confirm or decline it in the Beezy app.' : 'Booked in the Beezy app. Cancel it there, not here.',
    ].filter(Boolean).join('\n'),
  );
  return calendar.toString();
}
