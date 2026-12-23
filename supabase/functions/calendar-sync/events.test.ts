import { describe, expect, it } from 'vitest';
import { eventFile, readTimes, writeEvent, type CalendarBooking } from './events';

const from = new Date('2027-01-01T06:00:00Z');
const to = new Date('2027-03-04T06:00:00Z');

/** What an iPhone writes, New Orleans clock rules included. */
const calendar = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iPhone OS 26.1//EN',
    'BEGIN:VTIMEZONE', 'TZID:America/Chicago',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0600', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'DTSTART:20070311T020000', 'TZNAME:CDT', 'TZOFFSETTO:-0500', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0500', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'DTSTART:20071104T020000', 'TZNAME:CST', 'TZOFFSETTO:-0600', 'END:STANDARD',
    'END:VTIMEZONE',
    ...events.flatMap((e) => ['BEGIN:VEVENT', 'UID:one', 'DTSTAMP:20260601T000000Z', ...e.trim().split(/\n\s*/), 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');

const starts = (...events: string[]) => readTimes(calendar(...events), from, to).map((t) => t.startsAt).sort();

const MONTHLY = `
  SUMMARY:Ms. Dana monthly
  DTSTART;TZID=America/Chicago:20260602T090000
  DTEND;TZID=America/Chicago:20260602T110000
  RRULE:FREQ=MONTHLY;BYDAY=1TU`;

describe('reading Beezy’s calendar', () => {
  it('takes a job at its New Orleans time and passes on nothing about whose it is', () => {
    const times = readTimes(calendar(`
      SUMMARY:Ms. Dana 504-555-0142
      DTSTART;TZID=America/Chicago:20270112T090000
      DTEND;TZID=America/Chicago:20270112T113000`), from, to);
    expect(times).toEqual([
      { startsAt: '2027-01-12T15:00:00.000Z', endsAt: '2027-01-12T17:30:00.000Z', bookingId: null },
    ]);
  });

  it('repeats a monthly regular, at the same clock time either side of the time change', () => {
    // Set up in June (daylight time); 9 AM is 15:00 UTC in winter.
    expect(starts(MONTHLY)).toEqual([
      '2027-01-05T15:00:00.000Z', '2027-02-02T15:00:00.000Z', '2027-03-02T15:00:00.000Z',
    ]);
    const spring = readTimes(calendar(MONTHLY), new Date('2027-04-01T00:00:00Z'), new Date('2027-05-01T00:00:00Z'));
    expect(spring.map((t) => t.startsAt)).toEqual(['2027-04-06T14:00:00.000Z']);
  });

  it('follows one visit that was moved, and drops one that was deleted', () => {
    expect(starts(
      `${MONTHLY}\nEXDATE;TZID=America/Chicago:20270302T090000`,
      `RECURRENCE-ID;TZID=America/Chicago:20270202T090000
       DTSTART;TZID=America/Chicago:20270204T130000
       DTEND;TZID=America/Chicago:20270204T150000`,
    )).toEqual(['2027-01-05T15:00:00.000Z', '2027-02-04T19:00:00.000Z']);
  });

  it('sees a visit moved in from outside the window', () => {
    expect(starts(
      `DTSTART;TZID=America/Chicago:20260602T090000
       DTEND;TZID=America/Chicago:20260602T110000
       RRULE:FREQ=MONTHLY;COUNT=12`,
      `RECURRENCE-ID;TZID=America/Chicago:20270402T090000
       DTSTART;TZID=America/Chicago:20270226T090000
       DTEND;TZID=America/Chicago:20270226T110000`,
    )).toContain('2027-02-26T15:00:00.000Z');
  });

  it('fills the working day for an all-day job, each day it covers', () => {
    expect(readTimes(calendar(`
      SUMMARY:Ceramic coating
      DTSTART;VALUE=DATE:20270119
      DTEND;VALUE=DATE:20270121`), from, to)).toEqual([
      { startsAt: '2027-01-19T13:00:00.000Z', endsAt: '2027-01-19T23:00:00.000Z', bookingId: null },
      { startsAt: '2027-01-20T13:00:00.000Z', endsAt: '2027-01-20T23:00:00.000Z', bookingId: null },
    ]);
  });

  it('counts an all-day job with no end as one day', () => {
    expect(starts('DTSTART;VALUE=DATE:20270119')).toEqual(['2027-01-19T13:00:00.000Z']);
  });

  it('reads a time with no zone as New Orleans', () => {
    expect(starts('DTSTART:20270112T090000\nDTEND:20270112T110000')).toEqual(['2027-01-12T15:00:00.000Z']);
  });

  it('skips cancelled jobs, notes marked free, and anything outside the window', () => {
    const at = 'DTSTART:20270112T150000Z\nDTEND:20270112T170000Z';
    expect(starts(`${at}\nSTATUS:CANCELLED`)).toEqual([]);
    expect(starts(`${at}\nTRANSP:TRANSPARENT`)).toEqual([]);
    expect(starts('DTSTART:20270601T150000Z\nDTEND:20270601T170000Z')).toEqual([]);
  });
});

const booking: CalendarBooking = {
  id: '20000000-0000-4000-8000-000000000001',
  status: 'confirmed',
  startsAt: '2027-01-12T15:00:00+00:00',
  minutes: 150,
  vehicle: '2023 Porsche Macan',
  services: ['Luxe Wash', 'Clay Bar'],
  name: 'Dana Fontenot',
  phone: '5045550142',
  line1: '1428 Napoleon Ave',
  line2: null,
  city: 'New Orleans',
  postalCode: '70115',
  gateCode: '4410',
  parking: 'Driveway; on the right, by the oak',
};

describe('writing a booking', () => {
  const unfold = (ics: string) => ics.replace(/\r\n /g, '');

  it('comes back as the same time, known as the app’s own', () => {
    expect(readTimes(writeEvent(booking), from, to)).toEqual([
      { startsAt: '2027-01-12T15:00:00.000Z', endsAt: '2027-01-12T17:30:00.000Z', bookingId: booking.id },
    ]);
    expect(eventFile(booking.id)).toBe(`beezy-${booking.id}.ics`);
  });

  it('tells the crew what and where, and never the price', () => {
    const ics = unfold(writeEvent(booking));
    for (const part of ['Luxe Wash + Clay Bar · Dana Fontenot', '1428 Napoleon Ave', 'Gate code: 4410', '5045550142']) {
      expect(ics).toContain(part);
    }
    expect(ics).not.toContain('$');
  });

  it('marks a request that is not confirmed yet', () => {
    const ics = unfold(writeEvent({ ...booking, status: 'requested' }));
    expect(ics).toContain('SUMMARY:REQUEST: Luxe Wash');
    expect(ics).toContain('STATUS:TENTATIVE');
  });

  it('cannot be broken out of by what a customer types', () => {
    const ics = writeEvent({
      ...booking,
      name: 'X\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20270115T150000Z',
      parking: 'a\nATTENDEE:mailto:x@example.com',
    });
    expect(ics.match(/^BEGIN:VEVENT/gm)).toHaveLength(1);
    expect(ics).not.toMatch(/^ATTENDEE/m);
    expect(readTimes(ics, from, to)).toHaveLength(1);
  });

  it('is the same text every time, so an unchanged booking is not sent again', () => {
    expect(writeEvent({ ...booking })).toBe(writeEvent(booking));
  });
});
