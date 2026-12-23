import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCalendar } from './caldav';

// Answers in the shape iCloud gives them: a default namespace, full addresses
// on another host, a Reminders list among the calendars, events in CDATA.
const multistatus = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:">${body}</multistatus>`;
const response = (href: string, prop: string) =>
  `<response><href>${href}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
const list = (href: string, name: string, kind: string) =>
  response(href, `<displayname xmlns="DAV:">${name}</displayname><resourcetype xmlns="DAV:"><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name="${kind}" xmlns="urn:ietf:params:xml:ns:caldav"/></supported-calendar-component-set>`);

const HOME = 'https://p52-caldav.icloud.com:443/123/calendars/';
const EVENT = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Dana & Sons\nEND:VEVENT\nEND:VCALENDAR';

function icloud(calendars: string, signIn = 207) {
  const calls: { method: string; url: string; body: string; authorization: string }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = String(init.body ?? '');
    calls.push({ method: init.method!, url, body, authorization: new Headers(init.headers).get('authorization')! });
    if (init.method === 'PUT') return new Response(null, { status: 201 });
    if (init.method === 'DELETE') return new Response(null, { status: 404 });
    if (signIn !== 207) return new Response('', { status: signIn });
    const xml = body.includes('current-user-principal')
      ? response('/', '<current-user-principal xmlns="DAV:"><href xmlns="DAV:">/123/principal/</href></current-user-principal>')
      : body.includes('calendar-home-set')
        ? response('/123/principal/', `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">${HOME}</href></calendar-home-set>`)
        : init.method === 'REPORT'
          ? response('/123/calendars/jobs/a.ics', `<calendar-data xmlns="urn:ietf:params:xml:ns:caldav"><![CDATA[${EVENT}]]></calendar-data>`)
          : response('/123/calendars/', '<resourcetype xmlns="DAV:"><collection/></resourcetype>') + calendars;
    return new Response(multistatus(xml), { status: 207 });
  });
  return calls;
}

const server = { url: 'https://caldav.icloud.com/', user: 'beezy@example.com', password: 'pässword' };
const JOBS = list('/123/calendars/jobs/', 'Beezy &amp; Co', 'VEVENT');
const REMINDERS = list('/123/calendars/todo/', 'Reminders', 'VTODO');

afterEach(() => vi.unstubAllGlobals());

describe('finding the calendar', () => {
  it('follows iCloud to its own host and skips the Reminders list', async () => {
    const calls = icloud(JOBS + REMINDERS);
    const calendar = await openCalendar(server);
    expect(await calendar.read(new Date(0), new Date(1))).toEqual([EVENT]);
    expect(calls.at(-1)).toMatchObject({ method: 'REPORT', url: 'https://p52-caldav.icloud.com/123/calendars/jobs/' });
    expect(calls.at(-1)!.body).toContain('start="19700101T000000Z"');
    await calendar.write('beezy-1.ics', EVENT);
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: 'https://p52-caldav.icloud.com/123/calendars/jobs/beezy-1.ics' });
    await calendar.remove('beezy-1.ics'); // already gone is fine
  });

  it('asks which one when there are several, and takes the named one', async () => {
    const two = JOBS + list('/123/calendars/home/', 'Home', 'VEVENT');
    icloud(two);
    await expect(openCalendar(server)).rejects.toThrow('which_calendar: Beezy & Co, Home');
    await expect(openCalendar({ ...server, calendar: ' home ' })).resolves.toBeTruthy();
  });

  it('says so when Apple refuses the sign-in', async () => {
    icloud(JOBS, 401);
    await expect(openCalendar(server)).rejects.toThrow(/^sign_in$/);
  });
});
