import { describe, expect, it } from 'vitest';
import { dayKey, instantAt, isSlotOpen, openSlots, trucksOn, workDays, type BusyTime } from './schedule';

const NOW = new Date('2026-12-23T18:00:00Z'); // Wednesday noon in New Orleans
const MONDAY = '2026-12-28';
const time = (d: Date) =>
  d.toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
const TWO_TRUCKS = '2027-01-04';
const busy = (from: number, to: number, truck = 1, day = MONDAY): BusyTime => ({
  startsAt: instantAt(day, from * 60).toISOString(),
  endsAt: instantAt(day, to * 60).toISOString(),
  truck,
});

describe('New Orleans time', () => {
  it('converts wall clock to instant in winter and summer', () => {
    expect(instantAt('2026-12-28', 7 * 60).toISOString()).toBe('2026-12-28T13:00:00.000Z');
    expect(instantAt('2026-07-06', 7 * 60).toISOString()).toBe('2026-07-06T12:00:00.000Z');
  });

  it('is right on the days the clocks change', () => {
    expect(instantAt('2027-03-14', 7 * 60).toISOString()).toBe('2027-03-14T12:00:00.000Z');
    expect(instantAt('2026-11-01', 7 * 60).toISOString()).toBe('2026-11-01T13:00:00.000Z');
  });

  it('uses the local calendar day, not the UTC one', () => {
    expect(dayKey(new Date('2026-12-24T03:00:00Z'))).toBe('2026-12-23');
  });
});

describe('work days', () => {
  it('starts tomorrow and skips Sundays', () => {
    expect(workDays(NOW, 5, [])).toEqual([
      '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-29',
    ]);
  });

  it('skips days off and still fills the count', () => {
    expect(workDays(NOW, 4, ['2026-12-25'])).toEqual([
      '2026-12-24', '2026-12-26', '2026-12-28', '2026-12-29',
    ]);
  });
});

describe('open slots', () => {
  it('runs from 7 and always finishes by 5', () => {
    const slots = openSlots(MONDAY, 120, [], NOW).map(time);
    expect(slots[0]).toBe('7:00 AM');
    expect(slots.at(-1)).toBe('3:00 PM');
  });

  it('leaves 20 minutes either side of a booked job', () => {
    // Booked 10 to 12: a two-hour job must end by 9:40 or start from 12:20.
    const slots = openSlots(MONDAY, 120, [busy(10, 12)], NOW).map(time);
    expect(slots).toEqual(['7:00 AM', '7:30 AM', '12:30 PM', '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM', '3:00 PM']);
  });

  it('offers a job longer than a day only at opening, and only on a clear day', () => {
    expect(openSlots(MONDAY, 700, [], NOW).map(time)).toEqual(['7:00 AM']);
    expect(openSlots(MONDAY, 700, [busy(14, 16)], NOW)).toEqual([]);
  });

  it('has a second truck from 2 January 2027', () => {
    expect([trucksOn('2027-01-01'), trucksOn('2027-01-02')]).toEqual([1, 2]);
  });

  it('keeps a time open while either truck is free', () => {
    const one = [busy(10, 12, 1, TWO_TRUCKS)];
    expect(openSlots(TWO_TRUCKS, 120, one, NOW).map(time)).toContain('10:00 AM');
    const both = [...one, busy(10, 12, 2, TWO_TRUCKS)];
    expect(openSlots(TWO_TRUCKS, 120, both, NOW).map(time)).not.toContain('10:00 AM');
  });

  it('needs one truck free for the whole job, not two halves', () => {
    // Truck 1 is out 9 to 11, truck 2 from 11 to 1: neither can do 9 to 1.
    const split = [busy(9, 11, 1, TWO_TRUCKS), busy(11, 13, 2, TWO_TRUCKS)];
    expect(openSlots(TWO_TRUCKS, 240, split, NOW).map(time)).not.toContain('9:00 AM');
  });

  it('never offers a time that has passed', () => {
    expect(openSlots('2026-12-23', 60, [], NOW).map(time)[0]).toBe('12:30 PM');
  });

  it('rejects a chosen slot once the job outgrows it or someone takes it', () => {
    const three = instantAt(MONDAY, 15 * 60).toISOString();
    expect(isSlotOpen(three, 120, [], NOW)).toBe(true);
    expect(isSlotOpen(three, 180, [], NOW)).toBe(false);
    expect(isSlotOpen(three, 120, [busy(14, 16)], NOW)).toBe(false);
  });
});
