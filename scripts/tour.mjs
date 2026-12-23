/**
 * Walks the built shell and screenshots every screen in both themes.
 *
 * Catches what unit tests cannot see: a route that 404s, an asset that fails
 * under the Pages base path, a layout that breaks at phone width, a screen
 * that renders blank because a fixture lookup missed.
 *
 * Usage:
 *   VITE_SUPABASE_ANON_KEY=tour npm run build && npx serve site -l 4173   # site/<repo>/ mirrors Pages
 *   node scripts/tour.mjs http://localhost:4173/beezy_app/ ./shots
 */
import { mkdirSync } from 'node:fs';
import { launchChromium, assertGlassComposites } from './lib/browser.mjs';
import { closedDay, useFakeSupabase, TOUR_IDS } from './lib/fake-supabase.mjs';
import { fileURLToPath } from 'node:url';

/** A real photo for the condition step's file picker. */
const SAMPLE_PHOTO = fileURLToPath(new URL('../public/brand/photos/wheel-detail.webp', import.meta.url));

const baseUrl = (process.argv[2] ?? 'http://localhost:4173/beezy_app/').replace(/\/$/, '');
const outDir = process.argv[3] ?? 'shots';
const only = process.env.ONLY;
/**
 * `SHARD=2/3` takes every third screen, so parts can run side by side. The
 * two walked flows belong to the first part. All parts together are the tour.
 */
const [shard, shards] = (process.env.SHARD ?? '1/1').split('/').map(Number);
if (!(shard >= 1 && shard <= shards)) throw new Error(`bad SHARD: ${process.env.SHARD}`);

/**
 * [name, path, role, expected landing path]. Role is signed in before load
 * (scripts/lib/fake-supabase.mjs), so guarded routes resolve; null browses
 * signed out. A fourth entry is where the app should send that visitor.
 */
const SCREENS = [
  ['door', '/', null],
  ['welcome', '/detailing', null],
  ['chauffeur', '/chauffeur', null],
  ['chauffeur-build', '/chauffeur/book/build', null],
  ['chauffeur-review', '/chauffeur/book/review', null],
  ['chauffeur-trips', '/chauffeur/trips', null],
  ['chauffeur-places', '/chauffeur/places', null],
  ['sign-in', '/sign-in', null],
  ['gallery-signed-out', '/gallery', null],
  ['about-signed-out', '/about', null],
  ['garage-signed-out', '/garage', null, '/sign-in?next=%2Fgarage'],
  ['admin-signed-out', '/admin/clients', null, '/sign-in?next=%2Fadmin%2Fclients'],
  ['admin-as-customer', '/admin/clients', 'customer', '/'],
  ['home', '/detailing', 'customer'],
  ['choose', '/choose', 'customer'],
  ['owner-launch', '/', 'owner', '/admin'],
  ['garage', '/garage', 'customer'],
  ['garage-vehicle', `/garage/${TOUR_IDS.macan}`, 'customer'],
  ['garage-new', '/garage/new', 'customer'],
  ['garage-edit', `/garage/${TOUR_IDS.tahoe}/edit`, 'customer'],
  ['booking-detail', `/booking/${TOUR_IDS.upcoming}`, 'customer'],
  ['gallery', '/gallery', 'customer'],
  ['plan', '/plan', 'customer'],
  ['about', '/about', 'customer'],
  ['service-area', '/service-area', 'customer'],
  ['faq', '/faq', 'customer'],
  ['messages', '/messages', 'customer'],
  ['profile', '/settings/profile', 'customer'],
  ['admin-today', '/admin', 'owner'],
  ['admin-request', `/admin/requests/${TOUR_IDS.request}`, 'owner'],
  ['admin-schedule', '/admin/schedule', 'owner'],
  ['admin-jobs', '/admin/jobs', 'owner'],
  ['admin-job', '/admin/jobs/bk-202', 'owner'],
  ['admin-clients', '/admin/clients', 'owner'],
  ['admin-client', '/admin/clients/cli-001', 'owner'],
  ['admin-reporting', '/admin/reporting', 'owner'],
  ['admin-subscribers', '/admin/subscribers', 'owner'],
  ['admin-services', '/admin/services', 'owner'],
  ['admin-team', '/admin/team', 'owner'],
  ['admin-expenses', '/admin/expenses', 'owner'],
  ['admin-mileage', '/admin/mileage', 'owner'],
  ['admin-integrations', '/admin/integrations', 'owner'],
  ['tech-today', '/admin', 'tech'],
];

mkdirSync(outDir, { recursive: true });
const browser = await launchChromium();
// Before anything is captured: prove the glass is actually blurring. A tour
// whose screenshots silently lost every backdrop-filter is worse than no tour.
console.log(`  ok   glass composites (stripe range ${await assertGlassComposites(browser)})`);
const failures = [];

for (const scheme of ['light', 'dark']) {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    colorScheme: scheme,
    isMobile: true,
    hasTouch: true,
    baseURL: baseUrl,
  });

  for (const [index, [name, path, role, landing = path]] of SCREENS.entries()) {
    if (index % shards !== shard - 1) continue;
    if (only && !name.includes(only)) continue;
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(String(e)));
    page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
    page.on('response', (r) => {
      if (r.status() < 400) return;
      // GitHub Pages has no SPA rewrite: a deep link returns 404.html with a
      // 404 status, and the router takes over from there. That is expected and
      // is what dist/404.html exists for. A failing SUBRESOURCE is not.
      if (r.request().resourceType() === 'document') return;
      problems.push(`${r.status()} ${r.url()}`);
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // The console echo of the navigation 404 above, which carries no URL.
      if (/Failed to load resource.*404/.test(m.text())) return;
      problems.push(m.text());
    });

    const unexpected = await useFakeSupabase(page, role);

    await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);

    const { text, mounted } = await page.evaluate(() => ({
      text: document.body.innerText.trim(),
      // The app always mounts into #root. A static server's own error page has
      // no such element, so this distinguishes "the app rendered" from "the
      // server handed us something that merely has words on it" — a length
      // check alone lets a 404 page pass as a screen.
      mounted: (document.getElementById('root')?.childElementCount ?? 0) > 0,
    }));
    const url = page.url();

    if (!mounted) problems.push('app did not mount (#root empty or missing)');
    else if (text.length < 40) problems.push(`near-empty render (${text.length} chars)`);
    if (!url.endsWith(landing) && !(landing === '/' && url === `${baseUrl}/`)) {
      problems.push(`expected ${landing}, landed on ${url}`);
    }
    for (const request of unexpected) problems.push(`unstubbed Supabase request: ${request}`);

    if (scheme === 'light') {
      await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
    }

    if (problems.length) {
      failures.push({ name, scheme, problems: problems.slice(0, 3) });
      console.log(`  FAIL ${name} (${scheme})`);
      for (const p of problems.slice(0, 3)) console.log(`        ${p}`);
    } else {
      console.log(`  ok   ${name} (${scheme})`);
    }
    await page.close();
  }
  await context.close();
}

if (shard === 1) await walkFlows();
if (shard === Math.min(2, shards)) await walkStaffReply();

// ---------------------------------------------------------------------------
// Beezy confirms and declines (DECISIONS.md#0027)
// ---------------------------------------------------------------------------
//
// What matters is that he always knows whether the customer was told: a
// silent failure leaves someone waiting in their driveway.

async function walkStaffReply() {
  const problems = [];
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: true, hasTouch: true,
  });
  const staff = await context.newPage();
  staff.on('pageerror', (e) => problems.push(String(e)));
  await useFakeSupabase(staff, 'owner', { emails: [{ sent: true }, { sent: false, reason: 'failed' }] });
  try {
    await staff.goto(`${baseUrl}/admin/requests/${TOUR_IDS.request}`, { waitUntil: 'networkidle' });
    await staff.getByRole('button', { name: 'Confirm this time' }).click();
    await staff.getByText('Marcus Boudreaux was emailed').waitFor({ timeout: 5000 });
    await staff.screenshot({ path: `${outDir}/staff-confirmed.png`, fullPage: true });

    // The second email fails. The booking is off, so the word follows him to Today.
    await staff.getByRole('button', { name: 'Cancel booking' }).click();
    await staff.waitForURL(/\/admin$/);
    await staff.getByText('didn’t go out').waitFor({ timeout: 5000 });
    const text = staff.getByRole('link', { name: /^Text 504/ });
    if (!(await text.getAttribute('href'))?.startsWith('sms:504')) problems.push('no way to text the customer');
    await staff.screenshot({ path: `${outDir}/staff-email-failed.png` });
  } catch (err) {
    problems.push(String(err.message ?? err));
  }
  console.log(problems.length ? '  FAIL staff reply' : '  ok   staff reply (confirm, then cancel)');
  for (const p of problems) console.log(`        ${p}`);
  if (problems.length) failures.push({ name: 'staff-reply', problems });
  await context.close();
}

async function walkFlows() {
// ---------------------------------------------------------------------------
// Booking flow, walked rather than deep-linked
// ---------------------------------------------------------------------------
//
// The layout redirects a deep link into a later step back to the first
// unfinished one, so the only honest way to see these screens is to fill the
// flow in — which also tests that it actually works end to end.

const bookingContext = await browser.newContext({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2,
  colorScheme: 'light',
  isMobile: true,
  hasTouch: true,
});
const page = await bookingContext.newPage();
const flowProblems = [];
await useFakeSupabase(page, 'customer', { loseFirstSlot: true });
page.on('pageerror', (e) => flowProblems.push(String(e)));

const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
const advance = async () => {
  const button = page.getByRole('button', { name: /^(Continue|Done)$/ });
  if (await button.isDisabled()) throw new Error('Continue is disabled — step not satisfied');
  await button.click();
  await page.waitForTimeout(300);
};

try {
  await page.goto(`${baseUrl}/book/service`, { waitUntil: 'networkidle' });
  await shot('book-1-service');
  await page.getByText('Express Wash').first().click();
  await advance();

  await shot('book-2-vehicle');
  await page.getByText('Porsche Macan').first().click();
  await advance();

  await shot('book-3-condition-empty');
  // Two photos is the floor the step enforces. The tiles open the system
  // picker, so answer it with a real image, which the camera adapter then
  // resizes and re-encodes exactly as it would on a phone.
  for (const slot of [/exterior/i, /front seats/i]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: slot }).first().click();
    await (await chooser).setFiles(SAMPLE_PHOTO);
    await page.waitForTimeout(400);
  }
  if ((await page.locator('img[alt="Exterior"]').count()) !== 1) {
    throw new Error('captured photo did not appear on its tile');
  }
  await page.getByText('Heavy', { exact: false }).first().click();
  await shot('book-3-condition');
  await advance();

  await page.getByPlaceholder('1428 Napoleon Ave').fill('1428 Napoleon Ave');
  await page.getByPlaceholder('70115').fill('70115');
  const footerTotal = () => page.locator('footer .money').innerText();
  const inTown = await footerTotal();
  await page.getByLabel('City').fill('Slidell');
  if (!(await page.getByText('$45 travel fee').count())) flowProblems.push('no travel fee shown for Slidell');
  if ((await footerTotal()) === inTown) flowProblems.push('travel fee did not reach the total');
  await page.getByLabel('City').fill('New Orleans');
  await shot('book-4-location');
  await advance();

  // The stub has both trucks out tomorrow-or-Monday 10 to 12, so nothing in
  // that window may be offered.
  const offered = await page.locator('button').filter({ hasText: /AM|PM/ }).allInnerTexts();
  if (offered.some((t) => /^(10|11):\d\d AM/.test(t.trim()))) {
    flowProblems.push(`offered a time that is already booked: ${offered.join(' | ')}`);
  }
  if (await page.getByRole('button', { name: /^Sun/ }).count()) flowProblems.push('offered a Sunday');
  const off = new Date(`${closedDay()}T12:00:00Z`);
  const offChip = page.getByRole('button', { name: new RegExp(`\\b${off.getUTCDate()}(\\s*Full)?$`) });
  if (await offChip.count()) flowProblems.push(`offered a day off: ${closedDay()}`);
  await page.locator('button').filter({ hasText: /AM|PM/ }).first().click();
  await shot('book-5-time');
  await advance();

  if (await page.getByText('Deposit', { exact: true }).count()) flowProblems.push('review still shows a deposit');
  await shot('book-6-review');
  // Someone else takes the time first: back to the time step, told why, with
  // that time gone and everything else kept.
  await page.getByRole('button', { name: 'Send request' }).click();
  await page.waitForURL(/\/book\/time$/);
  await page.getByText('Someone just took that time').first().waitFor();
  await shot('book-6b-time-taken');
  await page.locator('button').filter({ hasText: /AM|PM/ }).first().click();
  await advance();

  // Sending the request is the step that writes: booking row, two uploads,
  // two photo rows — all answered by the stub.
  const sent = page.waitForRequest((r) => r.url().includes('/rest/v1/bookings') && r.method() === 'POST');
  const uploads = [];
  page.on('request', (r) => r.url().includes('/storage/v1/object/photos/') && uploads.push(r));
  await page.getByRole('button', { name: 'Send request' }).click();
  const booked = (await sent).postDataJSON();
  await page.waitForURL(/\/book\/confirm$/);
  await page.waitForTimeout(300);
  if (booked.status !== undefined) flowProblems.push('client sent a booking status');
  if (!booked.subtotal_cents || !booked.duration_minutes) flowProblems.push('booking sent without a price');
  if (uploads.length !== 2) flowProblems.push(`expected 2 photo uploads, saw ${uploads.length}`);

  await shot('book-7-confirm');

  const confirmText = await page.evaluate(() => document.body.innerText);
  if (!/Request sent/i.test(confirmText)) {
    flowProblems.push('confirm screen did not render the requested state');
  }
  // The estimate must have survived every step, not reset along the way.
  if (!/\$\d/.test(confirmText)) flowProblems.push('confirm screen shows no price');
  console.log(flowProblems.length ? '  FAIL booking flow' : '  ok   booking flow (7 steps)');
  for (const p of flowProblems) console.log(`        ${p}`);
} catch (err) {
  flowProblems.push(String(err.message ?? err));
  console.log('  FAIL booking flow');
  console.log(`        ${err.message ?? err}`);
}
if (flowProblems.length) failures.push({ name: 'booking-flow', problems: flowProblems });
await bookingContext.close();

// ---------------------------------------------------------------------------
// Chauffeur trip, walked (DECISIONS.md#0025)
// ---------------------------------------------------------------------------
//
// Fixtures only, so nothing should reach Supabase beyond the session read.
// What matters is that the rules hold in the browser: a missing flight
// blocks review, a party that outgrows the vehicle moves it up a class, and
// the estimate follows every change into Review.

const tripContext = await browser.newContext({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2,
  colorScheme: 'light',
  isMobile: true,
  hasTouch: true,
});
const tripPage = await tripContext.newPage();
const tripProblems = [];
await useFakeSupabase(tripPage, 'customer');
tripPage.on('pageerror', (e) => tripProblems.push(String(e)));
const tripShot = (name) => tripPage.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
const estimate = async () =>
  tripPage.locator('footer .money').innerText();

try {
  await tripPage.goto(`${baseUrl}/chauffeur`, { waitUntil: 'networkidle' });
  await tripPage.getByRole('button', { name: /^Airport/ }).click();
  await tripPage.waitForURL(/\/chauffeur\/book\/build$/);

  const review = tripPage.getByRole('button', { name: 'Review' });
  if (!(await review.isDisabled())) tripProblems.push('Review enabled with no flight number');
  await tripPage.getByLabel('Flight number').fill('dl 1423');

  const before = await estimate();
  await tripPage.getByRole('button', { name: 'Add a stop' }).click();
  await tripPage.getByRole('button', { name: /^Commander/ }).last().click();
  if ((await estimate()) === before) tripProblems.push('adding a stop did not change the estimate');

  const morePassengers = tripPage.getByRole('button', { name: 'More passengers' });
  for (let i = 0; i < 5; i++) await morePassengers.click(); // 2 → 7: only the Sprinter seats them
  if ((await tripPage.getByRole('radio', { checked: true }).innerText()).indexOf('Sprinter') === -1) {
    tripProblems.push('party of 7 did not move up to the Sprinter');
  }
  await tripShot('trip-1-build');

  const total = await estimate();
  await review.click();
  await tripPage.waitForURL(/\/chauffeur\/book\/review$/);
  const text = await tripPage.evaluate(() => document.body.innerText);
  if (!text.includes('DL 1423')) tripProblems.push('review lost the flight number');
  if (!text.includes(total)) tripProblems.push(`review total does not match the builder (${total})`);
  if (!(await tripPage.getByRole('button', { name: /Requests open soon/i }).isDisabled())) {
    tripProblems.push('review offers a request that cannot be sent');
  }
  await tripShot('trip-2-review');
  console.log(tripProblems.length ? '  FAIL chauffeur trip' : '  ok   chauffeur trip (build → review)');
  for (const p of tripProblems) console.log(`        ${p}`);
} catch (err) {
  tripProblems.push(String(err.message ?? err));
  console.log('  FAIL chauffeur trip');
  console.log(`        ${err.message ?? err}`);
}
if (tripProblems.length) failures.push({ name: 'chauffeur-trip', problems: tripProblems });
await tripContext.close();
}

await browser.close();
console.log(
  failures.length ? `\n${failures.length} screen(s) with problems` : `\nall screens ok`,
);
process.exit(failures.length ? 1 : 0);
