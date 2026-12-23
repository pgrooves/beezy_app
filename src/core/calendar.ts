/** What the calendar-sync function last recorded (0011). */
export interface CalendarState {
  syncedAt: string | null;
  error: string | null;
}

export interface CalendarStatus {
  tone: 'success' | 'warning' | 'neutral';
  label: string;
  detail: string;
}

/** The sync's state in Beezy's words. */
export function calendarStatus(state: CalendarState | null, now: Date): CalendarStatus {
  if (!state) return { tone: 'neutral', label: 'Checking', detail: 'Your jobs calendar' };
  if (state.error) return { tone: 'warning', label: 'Needs attention', detail: problem(state.error) };
  if (!state.syncedAt) return { tone: 'neutral', label: 'Not set up', detail: 'Your jobs calendar' };
  return { tone: 'success', label: 'Connected', detail: `Checked ${ago(state.syncedAt, now)}` };
}

function problem(error: string): string {
  const [code = '', rest = ''] = error.split(/: ?(.*)/s);
  if (code === 'sign_in') return 'Apple turned down the sign-in. It needs a new app password.';
  if (code === 'no_calendar') return 'No calendar was found on that Apple account.';
  if (code === 'which_calendar') {
    return rest ? `Which calendar has your jobs? Found: ${rest}` : 'No calendar was found on that Apple account.';
  }
  if (code === 'skipped') {
    return `Connected, but ${rest === '1' ? 'one event' : `${rest} events`} couldn’t be read, so ${rest === '1' ? 'its time' : 'their times'} may look open.`;
  }
  return 'Couldn’t reach your calendar last time. New phone jobs may not be blocked yet.';
}

function ago(when: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(when).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
