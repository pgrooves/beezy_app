/**
 * When Beezy works, and which start times are open.
 *
 * Pure, and always in New Orleans time: a customer booking from another time
 * zone still sees the hour Beezy will be in their driveway. The database
 * holds the same rules (migrations 0007 and 0009) and is the one that enforces them;
 * this decides what to offer. Change one, change the other.
 */

export const BUSINESS_TIME_ZONE = 'America/Chicago';

/** Minutes after midnight. 7 to 5, Monday to Saturday. */
export const OPEN_MINUTE = 7 * 60;
export const CLOSE_MINUTE = 17 * 60;
export const GAP_MINUTES = 20;
const CLOSED_WEEKDAY = 0; // Sunday

/** Jobs that can run at once. A second truck starts on 2 January 2027. */
export const trucksOn = (day: string) => (day >= '2027-01-02' ? 2 : 1);

/** Start times are offered on the half hour. */
const STEP_MINUTES = 30;
const WORKDAY_MINUTES = CLOSE_MINUTE - OPEN_MINUTE;
const MINUTE = 60_000;

/** A stretch already spoken for. Times only: never whose, or where. */
export interface BusyTime {
  startsAt: string;
  endsAt: string;
  /** Which truck is out. Another may still be free. */
  truck: number;
}

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});

function wallClock(instant: Date) {
  const p = Object.fromEntries(parts.formatToParts(instant).map((x) => [x.type, Number(x.value)]));
  return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour!, minute: p.minute! };
}

/** `2026-12-28` for the New Orleans calendar day an instant falls on. */
export function dayKey(instant: Date): string {
  const w = wallClock(instant);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

/** The instant a New Orleans wall-clock time happens, either side of daylight saving. */
export function instantAt(day: string, minuteOfDay: number): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wanted = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  const w = wallClock(new Date(wanted));
  const offset = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - wanted;
  // Clocks change at 2am and work starts at 7, so one pass is exact all day.
  const guess = new Date(wanted - offset);
  const g = wallClock(guess);
  return new Date(guess.getTime() + wanted - Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute));
}

/** The next `count` days Beezy works, starting tomorrow. `closed` lists his days off. */
export function workDays(now: Date, count: number, closed: readonly string[]): string[] {
  const [y, m, d] = dayKey(now).split('-').map(Number) as [number, number, number];
  const days: string[] = [];
  for (let i = 1; days.length < count; i++) {
    const date = new Date(Date.UTC(y, m - 1, d + i));
    const day = date.toISOString().slice(0, 10);
    if (date.getUTCDay() !== CLOSED_WEEKDAY && !closed.includes(day)) days.push(day);
  }
  return days;
}

/** Longer than a working day: starts at opening, and Beezy settles the finish. */
export const isMultiDay = (durationMinutes: number) => durationMinutes > WORKDAY_MINUTES;

/** True when a job here leaves the travel gap on both sides of everything this truck has booked. */
function clears(start: number, durationMinutes: number, busy: BusyTime[]): boolean {
  const gap = GAP_MINUTES * MINUTE;
  const end = start + durationMinutes * MINUTE;
  return busy.every(
    (b) => start >= new Date(b.endsAt).getTime() + gap || end + gap <= new Date(b.startsAt).getTime(),
  );
}

export function openSlots(day: string, durationMinutes: number, busy: BusyTime[], now: Date): Date[] {
  const lastStart = isMultiDay(durationMinutes) ? OPEN_MINUTE : CLOSE_MINUTE - durationMinutes;
  const trucks = Array.from({ length: trucksOn(day) }, (_, i) => busy.filter((b) => b.truck === i + 1));
  const slots: Date[] = [];
  for (let minute = OPEN_MINUTE; minute <= lastStart; minute += STEP_MINUTES) {
    const slot = instantAt(day, minute);
    if (slot > now && trucks.some((booked) => clears(slot.getTime(), durationMinutes, booked))) {
      slots.push(slot);
    }
  }
  return slots;
}

/** Still open for this job? The answer changes if the job grows or someone else books. */
export function isSlotOpen(iso: string, durationMinutes: number, busy: BusyTime[], now: Date): boolean {
  const slot = new Date(iso);
  return openSlots(dayKey(slot), durationMinutes, busy, now).some((s) => s.getTime() === slot.getTime());
}
