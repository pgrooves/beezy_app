import { describe, expect, it } from 'vitest';
import { calendarStatus } from './calendar';

const now = new Date('2027-01-12T15:00:00Z');
const status = (syncedAt: string | null, error: string | null = null) =>
  calendarStatus({ syncedAt, error }, now);

describe('calendar status', () => {
  it('is not set up until it has synced once', () => {
    expect(status(null).label).toBe('Not set up');
    expect(calendarStatus(null, now).label).toBe('Checking');
  });

  it('says when it last checked', () => {
    expect(status('2027-01-12T14:59:40Z').detail).toBe('Checked just now');
    expect(status('2027-01-12T14:35:00Z').detail).toBe('Checked 25 min ago');
    expect(status('2027-01-11T14:00:00Z').detail).toBe('Checked 1 day ago');
  });

  it('puts a problem ahead of an old success, in plain words', () => {
    expect(status('2027-01-12T14:59:40Z', 'sign_in')).toMatchObject({ tone: 'warning', label: 'Needs attention' });
    expect(status(null, 'which_calendar: Home, Work: Jobs').detail).toContain('Found: Home, Work: Jobs');
    expect(status(null, 'skipped: 2').detail).toContain('2 events');
    expect(status(null, 'http_503').detail).toContain('Couldn’t reach');
  });
});
