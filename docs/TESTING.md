# Testing

How to install the beta, what to check this phase, and how to report what you
find.

---

## Install it (iPhone)

Safari has no install button, so this is manual. It takes about fifteen
seconds.

1. Open **https://pgrooves.github.io/beezy_app/** in **Safari**. Chrome and
   Firefox on iOS cannot install to the Home Screen — it has to be Safari.
   (All lower-case. GitHub Pages URLs are case-sensitive, so a capitalised
   `Beezy_App` is a 404, not a redirect.)
2. Tap the **Share** button in the toolbar (square with an arrow pointing up).
3. Scroll down and tap **Add to Home Screen**.
4. Tap **Add**.

You should now have a **Beezy** icon — white car mark on black — that opens
full screen with no Safari address bar.

The app has an **Install this app** button that walks through the same steps
if you get lost. It disappears once you are installed.

### Android

Chrome offers **Install app** in its menu, or prompts on its own. Same URL.

---

## Updates

Updates arrive silently on next launch. When a new version is ready you get a
small **"A new version is ready — Reload"** bar at the bottom. Tap Reload.

If something looks wrong or stale, force it: close the app from the app
switcher and reopen. The build number at the bottom of the screen tells us
which version you were on — **include it in every report**.

---

## What to test now

**Signing in is new.** The app is invite-only during the beta: Beezy adds your
email first, then you sign in with a code.

- [ ] The app opens on a choice: **Detailing** or **Chauffeur**. Chauffeur
      is marked *Preview*
- [ ] Chauffeur → **Build a trip**: switch between Point to point, Airport
      and By the hour; add and remove stops; change passengers and bags and
      watch too-small vehicles grey out; the estimate changes with every
      tap. **Review** breaks the price down. *Requests open soon* is
      expected: nothing is sent yet, and the rates are examples
- [ ] Pick Detailing, close the app and reopen it: it goes straight to
      Detailing. The **Detailing** pill on Home, or ••• → **Detailing or
      Chauffeur**, brings the choice back
- [ ] Signed out, the home screen, Gallery, About, Service area and FAQ all open
- [ ] Book or Garage asks you to sign in, and brings you back there afterwards
- [ ] Enter your email → a six-digit code arrives (check spam) → you're in.
      On iPhone the code should appear above the keyboard
- [ ] Close the app and reopen it: still signed in
- [ ] ••• → **Profile & account**: change your name, Save, and it sticks
- [ ] **Sign out** returns you to the signed-out home
- [ ] An email that wasn't invited is told so, politely
- [ ] **Delete account** explains what goes and what's kept before doing it.
      Only try this on an account you're happy to lose — Beezy will need to
      invite you again

**Your garage and bookings are real now.**

- [ ] Garage → **Add a vehicle**. If you have the VIN, **Look up** fills it in
- [ ] Edit the car, then remove it — past bookings still show it by name
- [ ] Book a detail: pick a service, your car, then **take two real photos**
      (the tiles open your camera; *Choose from photos* uses your library)
- [ ] **Pin my exact spot** asks for your location only when you tap it, and
      booking works fine if you say no
- [ ] **Send request** → *Request sent*. Home shows it as *Requested*
- [ ] Open it from Home: your photos are there, and **Cancel booking** works
- [ ] Nothing is charged and no deposit is mentioned

**Beezy's side:** Today shows a **Requests** list at the top. Open one: the
customer's details, address, photos, and **Confirm this time** / **Decline**.
The customer is emailed, and the app says so if that failed. Everything
below the requests on Today, and the other admin tabs, is still an example.
A tech account sees fewer tabs and no money anywhere.

••• → **Monthly detailing** and **Text Beezy** open your messages app with his
number filled in. Anything not wired up yet says so.

**Prices and times are Beezy's real ones:**

- [ ] Washes stay inside the printed menu (Express $140 flat, Luxe $150–$190,
      Beezy $200–$300) whatever car and condition you pick
- [ ] A city outside the free list (••• → Service area) adds $45
- [ ] Only Monday to Saturday shows, no big holidays, and every job finishes by 5
- [ ] From 2 January 2027 a time can be booked twice, then it is gone
- [ ] Once the calendar is connected: a job added to Beezy's Apple calendar
      takes a truck in the app within a minute, and a booking in the app
      appears on the calendar

**The booking flow** is the screen that matters most:

- [ ] Home → **Book a detail**, then all seven steps
- [ ] The running total at the bottom updates as you pick things
- [ ] Picking a bigger vehicle raises it; so does a worse condition
- [ ] The Review step breaks the price down — base, vehicle, condition
- [ ] Choosing **Extreme** condition says Beezy will
      confirm on site
- [ ] Continue stays greyed out until the step has what it needs

**Getting around:**

- [ ] The bottom bar floats, and content scrolls *under* it
- [ ] The gold pill slides between tabs rather than jumping
- [ ] **•••** opens a sheet, not a page

**Worth a look:** Gallery (drag the before/after slider), Garage, About.

**Not built yet, on purpose:** payments, text messages, the schedule and jobs pipeline.

---

## Reporting

Text Beezy, or open a GitHub issue. Include:

1. **The build number** from the bottom of the screen (e.g. `0.1.0 · build a1b2c3d`)
2. Your phone and iOS version (Settings → General → About)
3. What you expected, and what happened
4. A screenshot or screen recording — a recording is worth ten sentences for
   anything involving animation or layout

Small and specific beats comprehensive. "The gold text on the white background
is hard to read outside" is a better report than "the design looks off."

---

## Running it locally

```bash
npm install
cp .env.example .env     # fill in VITE_SUPABASE_ANON_KEY
npm run dev
```

The anon key is in the Supabase dashboard under **Settings → API**. It is a
public value by design — it ships in the client bundle — and is safe only
because row-level security enforces access (DECISIONS.md#0003).

### Checks

```bash
npm run typecheck
npm run lint       # includes the portability boundary rules
npm test           # includes boundary enforcement regression tests
npm run build
npm run brand      # regenerate icons/logos from assets/brand-src/
```

CI runs all of these on every PR, plus a Lighthouse PWA audit, and fails if
`public/` has drifted from what `npm run brand` produces.

Note the service worker is disabled in dev (`devOptions.enabled: false`), so
install and offline behaviour must be tested against a real build:

```bash
npm run build && npm run preview
```
