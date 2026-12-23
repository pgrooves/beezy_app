// The little of CalDAV that iCloud needs: find the calendar, read a stretch
// of it, write or remove one event.

import { XMLParser } from 'fast-xml-parser';

/** `code` is safe to store and show to staff; it never holds a password. */
export class CalendarError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const TIMEOUT_MS = 12_000;

// Shapes come from the server's XML.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Xml = any;

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (name) => ['response', 'propstat', 'comp'].includes(name),
  // Only &lt; &amp; and friends; a server's own entities are not expanded.
  processEntities: false,
});

const decode = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

export interface CalendarServer {
  url: string;
  user: string;
  password: string;
  /** Which calendar. Optional when the account has only one. */
  calendar?: string;
}

export async function openCalendar(server: CalendarServer) {
  const bytes = new TextEncoder().encode(`${server.user}:${server.password}`);
  const authorization = `Basic ${btoa(String.fromCharCode(...bytes))}`;

  async function call(method: string, url: string, body?: string, headers: Record<string, string> = {}) {
    let res: Response;
    try {
      res = await fetch(url, {
        method, body,
        headers: { Authorization: authorization, ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CalendarError('unreachable');
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      throw new CalendarError('sign_in');
    }
    return res;
  }

  async function dav(method: string, url: string, depth: string, body: string) {
    const res = await call(method, url, `<?xml version="1.0" encoding="utf-8"?>${body}`, {
      Depth: depth,
      'Content-Type': 'application/xml; charset=utf-8',
    });
    const text = await res.text();
    if (res.status !== 207) throw new CalendarError(`http_${res.status}`);
    const responses: Xml[] = parser.parse(text).multistatus?.response ?? [];
    return responses.map((r) => ({
      // iCloud answers with full addresses on another host; others use paths.
      url: new URL(decode(String(r.href)), res.url || url).href,
      props: Object.assign({}, ...(r.propstat ?? []).filter((p: Xml) => String(p.status).includes(' 200')).map((p: Xml) => p.prop)) as Xml,
      base: res.url || url,
    }));
  }

  const link = async (url: string, prop: string, ns: string) => {
    const [found] = await dav('PROPFIND', url, '0',
      `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><${ns}:${prop}/></d:prop></d:propfind>`);
    const href = found?.props[prop]?.href;
    if (!href) throw new CalendarError('no_calendar');
    return new URL(decode(String(href)), found!.base).href;
  };

  const principal = await link(server.url, 'current-user-principal', 'd');
  const home = await link(principal, 'calendar-home-set', 'c');

  const calendars = (await dav('PROPFIND', home, '1',
    '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>'))
    .filter((c) => c.props.resourcetype && typeof c.props.resourcetype === 'object' && 'calendar' in c.props.resourcetype)
    // Reminders lists are calendars too, but hold no events.
    .filter((c) => {
      const kinds: Xml[] = c.props['supported-calendar-component-set']?.comp ?? [];
      return !kinds.length || kinds.some((k) => k['@_name'] === 'VEVENT');
    })
    .map((c) => ({ url: c.url, name: decode(String(c.props.displayname ?? '')).trim() }));

  const wanted = server.calendar?.trim().toLowerCase();
  const matches = wanted ? calendars.filter((c) => c.name.toLowerCase() === wanted) : calendars;
  if (matches.length !== 1) {
    throw new CalendarError(`which_calendar: ${calendars.map((c) => c.name).join(', ')}`.slice(0, 300));
  }
  const base = matches[0]!.url.replace(/\/?$/, '/');
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '');

  return {
    /** Every event file that touches this stretch, as text. */
    async read(from: Date, to: Date): Promise<string[]> {
      const found = await dav('REPORT', base, '1',
        `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
      return found.map((f) => f.props['calendar-data']).filter(Boolean).map((data: Xml) =>
        decode(String(typeof data === 'object' ? data['#text'] : data)));
    },

    async write(file: string, ics: string) {
      const res = await call('PUT', base + file, ics, { 'Content-Type': 'text/calendar; charset=utf-8' });
      await res.body?.cancel();
      if (!res.ok) throw new CalendarError(`http_${res.status}`);
    },

    async remove(file: string) {
      const res = await call('DELETE', base + file);
      await res.body?.cancel();
      // Already gone is what was asked for.
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new CalendarError(`http_${res.status}`);
    },
  };
}
