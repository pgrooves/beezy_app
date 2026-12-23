// calendar-sync — keeps Beezy's Apple calendar and the app telling the same
// story. See docs/DECISIONS.md#0030.
//
//   App → calendar: every live booking is an event; cancelled ones are removed.
//   Calendar → app: every other event has a truck out for that time.
//
// The app calls it when someone is about to look at times and after a booking
// changes, so there is no timer to keep running. Any signed-in person may
// call: it takes no input, returns nothing about anyone, and goes to Apple at
// most once a minute unless a booking is waiting.
//
// Secrets, set in Supabase (never in the repo or a chat):
//   ICLOUD_USER      Beezy's Apple account email
//   ICLOUD_PASSWORD  an app-specific password made at account.apple.com
//   ICLOUD_CALENDAR  the calendar's name, when the account has more than one

import { createClient } from '@supabase/supabase-js';
import { CalendarError, openCalendar } from './caldav.ts';
import { eventFile, readTimes, writeEvent, type CalendarBooking, type CalendarTime } from './events.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

const DAY = 86_400_000;

async function fingerprint(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(401, { error: 'Sign in again, then retry.' });
  const url = Deno.env.get('SUPABASE_URL')!;
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await asCaller.auth.getUser();
  if (userError || !userData.user) return json(401, { error: 'Sign in again, then retry.' });

  const user = Deno.env.get('ICLOUD_USER')?.trim();
  const password = Deno.env.get('ICLOUD_PASSWORD')?.trim();
  if (!user || !password) return json(200, { connected: false });

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  try {
    const { data: work, error: workError } = await admin.rpc('calendar_work');
    if (workError) throw new CalendarError('database');
    const bookings = work.bookings as (CalendarBooking & { pushed: string | null })[];
    const remove = work.remove as string[];

    const writes: { id: string; ics: string; print: string }[] = [];
    for (const b of bookings) {
      const ics = writeEvent(b);
      const print = await fingerprint(ics);
      if (print !== b.pushed) writes.push({ id: b.id, ics, print });
    }

    const { data: mine, error: claimError } = await admin.rpc('claim_calendar_sync', {
      waiting: writes.length + remove.length > 0,
    });
    if (claimError) throw new CalendarError('database');
    if (!mine) return json(200, { connected: true });

    const calendar = await openCalendar({
      url: Deno.env.get('ICLOUD_URL') ?? 'https://caldav.icloud.com/',
      user, password,
      calendar: Deno.env.get('ICLOUD_CALENDAR'),
    });

    for (const w of writes) {
      await calendar.write(eventFile(w.id), w.ics);
      const { error } = await admin
        .from('calendar_pushes').upsert({ booking_id: w.id, fingerprint: w.print });
      if (error) throw new CalendarError('database');
    }
    for (const id of remove) {
      await calendar.remove(eventFile(id));
      const { error } = await admin.from('calendar_pushes').delete().eq('booking_id', id);
      if (error) throw new CalendarError('database');
    }

    // Two months, matching the furthest the app looks ahead.
    const from = new Date(Date.now() - DAY);
    const to = new Date(Date.now() + 62 * DAY);
    const blocks: CalendarTime[] = [];
    let unreadable = 0;
    for (const ics of await calendar.read(from, to)) {
      try {
        blocks.push(...readTimes(ics, from, to));
      } catch {
        // One event Apple wrote oddly must not free up everyone else's times.
        unreadable += 1;
      }
    }

    // The app's own events already hold a truck through their booking, unless
    // Beezy dragged one to another time: then that time is taken as well.
    const booked = new Map(bookings.map((b) => [b.id, new Date(b.startsAt).getTime()]));
    const outside = blocks.filter((t) => {
      if (!t.bookingId) return true;
      const at = booked.get(t.bookingId);
      return at !== undefined && at !== new Date(t.startsAt).getTime();
    });

    const { error: saveError } = await admin.rpc('replace_calendar_blocks', {
      blocks: outside.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })),
    });
    if (saveError) throw new CalendarError('database');
    if (unreadable) {
      console.error('calendar-sync: events skipped', unreadable);
      await admin.from('calendar_state').update({ error: `skipped: ${unreadable}` }).eq('id', true);
    }
    return json(200, { connected: true });
  } catch (error) {
    const code = error instanceof CalendarError ? error.code : 'unexpected';
    console.error('calendar-sync: failed', code.split(':')[0]);
    await admin.from('calendar_state').update({ error: code }).eq('id', true);
    // The last good copy of the calendar stays in force.
    return json(200, { connected: true });
  }
});
