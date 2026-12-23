# Progress ledger

The running record of where the build is, what is waiting on whom, and what
comes next. It exists so that no thread starts cold and no outstanding item
is forgotten between sessions.

**Every working session reads this first and updates it before finishing.**
Tick items off with the date rather than deleting them, add anything new the
moment it is discovered, and keep the "Next up" section true. Reasoning
belongs in [DECISIONS.md](DECISIONS.md); this file links to it rather than
repeating it.

_Last updated: 2026-12-23 — Confirmation emails are live ([#0027](DECISIONS.md)), and the first real one arrived 2026-12-23. Brandon's prices, hours, travel fee and no double booking are live ([#0026](DECISIONS.md)). His second round is answered and live ([#0028](DECISIONS.md)). Brandon is signed in. Apple Calendar sync and the flat $140 Express are built and tested, **not live** ([#0029, #0030](DECISIONS.md)). Next: put them live, connect his calendar, then the team's job screens. No deposits, so no Square._

---

## Phases

| Phase | Scope | State |
|---|---|---|
| 1 | Repo, PWA pipeline, CI → Pages, Supabase base schema, docs | Done |
| 2 | Navigable shell on fixtures | Done |
| 3 | Supabase auth, real data, account deletion | **Done and deployed.** Sign-in waits only on the credentials handover below |
| 4 | Confirmation email, Apple Calendar | Email live 2026-12-23; calendar built, not connected. Square dropped: no deposits |
| 5 | Today, Schedule, Jobs pipeline, Clients, photo checklists | |
| 6 | Subscriptions | |
| 7 | Reporting | |
| 8 | Push, SMS, referrals, production Square, store submission | |

### Chauffeur track ([DECISIONS.md#0024](DECISIONS.md))

A second line of business behind a front door at launch. Sizes are relative.

| Step | Scope | Size | State |
|---|---|---|---|
| C1 | Front door, line switch, Detailing home at `/detailing`, Chauffeur placeholder | S | **Done 2026-10-30**, on main |
| C2 | Chauffeur customer screens on fixtures: trip builder, live estimate, review ([#0025](DECISIONS.md)) | M | **Done 2026-10-30**, on main |
| C3 | `business_line`, `trips`, `trip_stops`, `fleet_vehicles`, `rate_cards` + RLS; `quote-trip` and `places` edge functions | L | Waits on the questions below and a Google Maps billing account |
| C4 | Dispatch on Today: lanes per person and vehicle, conflict check, calendar sync per line | M | Waits on Phase 4 calendar sync |
| C5 | Chauffeur's view, live trip status, "on location" text | M | Waits on Phase 8 SMS |

---

## Waiting on Trey and Brandon's credentials handover

Nothing below can be done by Claude: each needs a login only Trey or
Brandon holds. _Checked live 2026-12-22: Trey's account did sign in on
2026-10-01 at 23:10 UTC, 50 seconds after an email was sent, and had a
session active on 2026-12-13. So sign-in works for at least one account;
Trey to confirm it was the branded code email, then tick 1a and 2. Nobody
else is on the allowlist, and there are no vehicles or bookings yet._

- [x] _Branded code email received by Trey, 2026-12-23._ **1a. Temporary sender (decided 2026-10-01):** sign-in emails send
      from `pocketgroovespublishing@gmail.com` with sender name `Beezy`, via
      Gmail SMTP (`smtp.gmail.com`, port 587, app password from that
      account) until the handover. Trey sets this up; tick when a code email
      has arrived. Steps in the conversation summary and in
      `supabase/templates/README.md`.
- [ ] **1. Permanent sender at the handover.** Replace the temporary Gmail
      SMTP with Beezy's own address. Options: the Beezy Gmail
      (`beezyluxurydetailing@gmail.com`, app password from that account), or
      a domain-verified service such as Resend (needs DNS access — see
      *Open — Outbound email sending domain* in DECISIONS.md). Supabase →
      Authentication → Emails → SMTP Settings; the templates need no change.
      [DECISIONS.md#0021](DECISIONS.md)
- [x] _Both done and working 2026-12-23 (eight-digit code)._ **2. Paste in the branded sign-in emails.** Ready in
      `supabase/templates/` (see its README): Beezy logo, the code in large
      type, no link, no mention of Supabase. Only editable once SMTP is on.
      Set the SMTP sender name to `Beezy`. Until then Supabase sends its own
      unbranded email with a link instead of a code, which the app cannot
      use — seen 2026-10-01 when Trey first tried to sign in.
- [x] _Trey's account created as owner on first sign-in attempt, 2026-10-01 (confirmed in `profiles`)._
- [ ] **3. Transfer ownership to Brandon** when ready. Trey's invite is
      `owner` today (`tester_allowlist`). Add Brandon's email to the
      allowlist with role `owner`; once Brandon has signed in, set Trey's
      profile role as agreed. Role changes are SQL or an edge function only
      — the app cannot change roles ([DECISIONS.md#0020](DECISIONS.md)).
- [ ] **4. Invite the beta testers.** Insert their emails (lower-case) into
      `tester_allowlist`; role defaults to `customer`.

## Waiting on Trey (no credentials needed)

- [x] **5. Run the anonymisation trigger SQL** — _done 2026-10-01 by Trey; trigger `profiles_anonymise_bookings` confirmed live and enabled._ in the Supabase SQL editor
      (https://supabase.com/dashboard/project/bdbarnvjktpfdogcfjvx/sql/new).
      The Supabase MCP connector cannot run it from a session — it holds any
      statement that deletes rows for a confirmation that never arrives
      ([DECISIONS.md#0023](DECISIONS.md)). Copy it from
      `supabase/manual/0005_part7_anonymise.sql` (raw on GitHub), not from a
      chat: phones turn `old.id` into a link and indentation into
      non-breaking spaces, which failed on 2026-10-01 with a syntax error at
      "before". Not blocking: in-app deletion
      already anonymises; only dashboard deletions would skip it. After it
      runs, a session should confirm the trigger exists.

## Waiting on Trey and Brandon: Chauffeur (blocks C3)

- [x] _Merge C1 — done 2026-10-30 at Trey's request. Testers now see the
      front door, with Chauffeur shown as *Coming soon*._
- [ ] **Own vehicles, or a partner operator at first?** Decides whether
      Fleet is a real screen or a list of classes.
- [ ] **The vehicles:** make and model, seats, bag space, how many.
- [ ] **Rates:** hourly and minimum hours per class, airport flat rate,
      extra-stop fee, after-hours fee, gratuity included or added.
- [ ] **Permits and insurance.** New Orleans for-hire permits (CPNC per
      vehicle, permit per driver, via the Ground Transportation Bureau, as
      we understand it) and commercial auto cover. Confirm before any paid
      trip.
- [ ] **Service area** (MSY and Greater New Orleans only?), **name and
      mark** ("Beezy Chauffeur" under the current logo?), **cancellation and
      wait-time policy**, and who drives at launch.

## App Store readiness (reviewed 2026-12-22)

Found by reading the code, the live database and Apple's current guidelines.

- [x] _Fixed 2026-12-23, #0026._ **Sample data shown to customers as their own.** Plan (*Active*),
      Invoices, the `MARCUS25` referral code and the *1 wash left* line in
      `src/app/routes.ts` are fixtures; the More row carries no sample label.
      Remove or hide before inviting testers.
- [x] _Fixed 2026-12-23._ **Buttons that do nothing:** switch, skip, pause and cancel plan,
      *Share code*, *Text 504-609-0914* on Messages.
- [x] _Fixed 2026-12-23, migration 0007._ **Booking times ignore other bookings.** Nothing checks for overlap in
      the app or the database, so two customers can request the same slot.
- [ ] **`scripts/seed-demo.ts` does not exist**, though COMPLIANCE.md
      describes it. App Review needs a working demo account.
- [ ] **COMPLIANCE.md corrections.** No Google sign-in exists, so 4.8 does
      not currently require Sign in with Apple. Goods and services outside
      the app is now 3.1.3(e), not 3.1.5(a), including in the drafted
      reviewer note; account sign-in is 5.1.1(v), not (iv).
- [ ] **Trey and Brandon: choose the route.** PWA for now, or a native
      build; and whether Chauffeur is left out of a first store version.
- [ ] **Brandon: Apple Developer account** in the business's name. An LLC
      or corporation needs a D-U-N-S number; a sole proprietor enrolls as an
      individual.

## Live with Brandon's rules (2026-12-23, approved by Trey)

- [x] Migration `0007` applied to the live database and checked.
- [x] Branch merged to `main`, which deploys it.
- [x] `beezyluxurydetailing@gmail.com` invited as `owner`. No email is sent
      by the invite; Trey tells him.
- [x] _2026-12-23._ Brandon signed in as owner. Trey stays an owner too (item 3 of the handover).
- [ ] **Invite no customers** until phone jobs block times (calendar sync).

## Confirmation emails: go-live steps ([#0027](DECISIONS.md))

- [x] _Working 2026-12-23. First test, 2026-12-23
      14:08 UTC: `booking-email` answered `not_configured`, so it cannot see
      secrets under these exact names. A stray colon in the name; fixed by Trey, and the next send worked._ Add two secrets in Supabase → Edge Functions → Secrets.
      `SMTP_USER` is `pocketgroovespublishing@gmail.com` (the temporary
      sender, item 1a) and `SMTP_PASS` is a Google app password for it.
      Never in a chat or the repo.
- [x] _2026-12-23._ Migration `0008` applied, `booking-email` deployed
      (`verify_jwt` on), merged to `main`.
- [x] _2026-12-23._ One real confirmation sent through Gmail and received by Trey.
- [x] _2026-12-23._ Test booking cancelled; the cancellation email arrived
      too. The cancelled row stays in `bookings`, marked TEST.
- [ ] At the handover, change both secrets along with item 1.

## Brandon's second round: answered 2026-12-23 ([#0028](DECISIONS.md))

- [x] Two trucks, two jobs at once, from 2 January 2027.
- [x] Clay Bar $399, Headlight $99, Ceramic $879, pet hair $60, sand $45: right.
- [x] Gretna, Harahan, Jefferson, Destrehan: no travel fee.
- [x] No deposits. **Square is not needed for now.**
- [x] Monthly clients: $140.
- [x] Off all big holidays. Our list is a guess, below.
- [x] He owns the Apple calendar and offered to share it.
- [x] He wants his team to see their jobs in the app.

- [x] _2026-12-23, approved by Trey._ Migration `0009` applied and merged to
      `main`. The connector ran its `DROP CONSTRAINT` without holding it.

**Sign-in for new people, fixed 2026-12-23:**

- [x] _Done by Trey, 2026-12-23._ Paste `supabase/templates/confirm_signup.html` into Supabase →
      Authentication → Emails → **Confirm signup**. Only *Magic link* was
      done, so first-timers get Supabase's email with a link and no code.
      Seen by Brandon, 2026-12-23. Way round it for one person: tap the
      link, then ask for a code again.
- [x] _2026-12-23, 15:18 UTC._ Brandon signed in as owner, with a code. The
      *Confirm signup* template is pasted in and works.

**Still to ask Brandon:**

- [x] _2026-12-23._ Monthly detail: one wash a month, the Express Wash
      contents, $140 (he just raised it).
- [x] _2026-12-23._ Express Wash is $140 every time, one-off or monthly
      ([#0029](DECISIONS.md)).
- [ ] The Luxe Wash starts at $140 too, so on a small car the bigger wash
      costs the same as the Express. Does Luxe go up, and to what?
- [x] _2026-12-23._ Days off: our list stands, nothing to add.
- [ ] Team: one employee, Anthony, who should see only his own jobs. Brandon
      does not have his email (2026-12-23). Also ask whether he always runs
      the same truck. Not needed until those screens are built.
- [x] _2026-12-23._ Calendar: only jobs on it, and a ceramic coating is an
      all-day event.
- [x] _2026-12-23._ Customer list: there is none. His regulars are monthly
      repeating events in his Apple calendar. So nothing to import, and the
      calendar sync **must expand repeating events**, or his best customers'
      times would look free.

## Apple Calendar: go-live steps ([#0030](DECISIONS.md))

- [x] _2026-12-23._ Built, and tested against a stand-in calendar server.
- [ ] **Trey: approve going live.** Then apply `0010` and `0011`, deploy
      `calendar-sync` (`verify_jwt` on), merge to `main`. Safe before the
      calendar is connected: it answers `connected: false` and does nothing.
- [ ] Brandon, on **his own** Apple account (not Trey's; Trey, 2026-12-23),
      makes an app-specific password at account.apple.com.
- [ ] Supabase → Edge Functions → Secrets: `ICLOUD_USER` (his Apple account
      email), `ICLOUD_PASSWORD`. Never in a chat or text. No colon in names.
- [ ] Open Admin → Integrations. If it lists several calendars, add
      `ICLOUD_CALENDAR` with the name of the jobs one.
- [ ] Check: a phone job blocks its time; a test booking appears on his
      calendar and goes when cancelled; a monthly regular shows as busy.
- [ ] Then the first customers can be invited.

## Agenda for Brandon (written 2026-12-22)

_Answered 2026-12-23: prices, travel, hours, Square (has one), calendar
(Apple, shared with employees), and his login email._

Connections checked in code and live that day: Supabase, email sign-in and
GitHub Pages are working; NHTSA VIN lookup is coded but untested on a phone;
Square, Google Calendar, confirmation email, SMS, push and Google Maps are
not started. The repo has no Stripe, Shopify or AI service.

- [x] Services, prices and travel fee. The deposit is still unconfirmed.
- [x] Working days, hours and travel gap. Days off still open.
- [x] Square: he has an account.
- [x] Calendar: Apple, shared with employees. Not Google.
- [ ] Permanent email sender, and who controls DNS for `beezynola.com`
      (items 1 and 2 above).
- [x] His email, for the owner account (item 3).
- [ ] 5 to 10 real customers willing to test (item 4).
- [ ] Is Chauffeur on hold or going ahead? If ahead, the Chauffeur questions.
- [ ] Sole proprietor or LLC, for the Apple account.

## After the handover, verify

- [ ] Sign in as `trey@pgrooves.com` on an installed iPhone: code arrives,
      iOS offers it above the keyboard, the app opens on Today as owner.
- [ ] A tester signs in, adds a car, books with photos; the request shows
      on Today; Confirm changes it to Confirmed on the tester's side.
- [ ] Delete a throwaway tester account in the app: photos gone from the
      bucket, any completed booking anonymised.
- [ ] VIN **Look up** works against NHTSA from a real phone (never
      verified: the build sandbox cannot reach vpic.nhtsa.dot.gov).

---

## Next up: Phase 4

Buildable now, with test or sandbox credentials where a real login is not
yet available:

- **Apple Calendar**: built; the steps to go live are above.
- **The team's job screens**: Anthony sees only his own jobs, so a booking needs
  a person, not just a truck. Schedule, Jobs and Clients are still sample data.
- ~~**Confirmation email**~~ live 2026-12-23.

Chauffeur C3 waits on the questions above. Nothing else on the Chauffeur
track is buildable until they are answered, except polish to the C2 preview.

## Things a new session should know

- **Supabase MCP and destructive SQL.** `apply_migration` / `execute_sql`
  time out on any `DROP` or row-deleting statement (they wait on a
  confirmation a remote session cannot give). Write migrations with
  `ALTER` / `CREATE OR REPLACE`; anything that must delete goes to Trey as
  a paste-in, recorded above.
- **The `SUPABASE_SERVICE_ROLE_KEY` in the session environment belongs to a
  different project** (Home Church App, ref `ibqkumxfltfiuqevviji`). Never
  use it against Beezy.
- **The sandbox cannot reach** `*.supabase.co` or `vpic.nhtsa.dot.gov`
  directly. Use the Supabase MCP for the database; the browser checks use
  `scripts/lib/fake-supabase.mjs`.
- **Live migration history** records 0005 as six parts
  (`bookings_photos_1…6`) plus `fk_indexes`; the repo files are the source
  of truth.
- **Before pushing:** `npm run typecheck && npm run lint && npm test`,
  `supabase/tests/run.sh` against a local Postgres, a build with
  `VITE_SUPABASE_ANON_KEY=tour`, then `node scripts/tour.mjs` against it
  (`SHARD=1/4` … `4/4` side by side is much faster)
  ([TESTING.md](TESTING.md), [DECISIONS.md#0015](DECISIONS.md)).
- **Running the tour locally,** build with the real `VITE_SUPABASE_URL`
  (the fake intercepts that host, not any other) and copy `dist/404.html`
  to the server root as well: `npx serve` does not serve the app's own
  404 for deep links the way Pages does, and the booking flow starts in a
  fresh context with no service worker to cover for it.
