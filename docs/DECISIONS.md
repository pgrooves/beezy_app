# Architecture decisions

A running log. Each entry records what we chose, why, and what would make us
revisit it. Newest decisions go at the bottom; numbers are stable and are
referenced from code comments.

---

## 0001 — The portability boundary is enforced by CI, not by convention

**Date:** 2026-09-11 · **Status:** Active

**Context.** The beta ships as a PWA on GitHub Pages. Later the same product
goes to the App Store and Google Play. Apple rejects thin web wrappers under
Guideline 4.2, so the iOS path is likely a genuine React Native port of the
view layer (or a Capacitor build with substantive native capability). Either
way, the value of the codebase at port time is however much of it is *not*
tied to the DOM.

**Decision.** Three hard layers, enforced by lint rules that fail CI:

| Layer | Path | Rule |
|---|---|---|
| Logic | `src/core` | No React, no DOM, no imports from the view layer |
| Capability | `src/lib/platform` | The only place allowed to touch browser globals |
| View | `src/routes`, `src/components` | May import from either, never the reverse |

`eslint.config.js` rejects `window`, `document`, `navigator`, `localStorage`,
`sessionStorage` and `indexedDB` anywhere outside `src/lib/platform`, and
rejects React or view imports inside `src/core`.
`src/main.tsx` is the single exemption: mounting is inherently host-specific
and that file is replaced wholesale by the native entry point.

**Why enforced rather than documented.** A boundary described in a README
decays within weeks — the violation is always one line and always urgent.
A boundary that breaks the build does not decay. `src/lib/platform/boundary.test.ts`
asserts the rules still fire, because a green `npm run lint` on a clean tree
proves nothing about whether the enforcement is still wired up.

**Revisit if** we abandon the native port entirely, which would make the
indirection pure cost.

---

## 0002 — Design tokens live in TypeScript; CSS is generated

**Date:** 2026-09-11 · **Status:** Active

**Context.** The brief requires one source of truth for colour, spacing,
radius and type that can be re-exported as a React Native theme object.
Tailwind v4 configures itself from CSS, which is the wrong direction.

**Decision.** `src/theme/tokens.ts` is authoritative — plain data, no imports.
`scripts/generate-tokens.mjs` emits `src/theme/tokens.css` (custom properties
plus a Tailwind `@theme` block that references them). The generated file is
gitignored and rebuilt before every `dev` and `build`. React Native will
import `tokens.ts` directly and never see the CSS.

Components reference `var(--c-*)`, never a hex literal.

---

## 0003 — The repo is public, so RLS *is* the security model

**Date:** 2026-09-11 · **Status:** Active

**Context.** GitHub Pages on the free tier requires a public repo. The entire
client bundle and its source are readable by anyone, including every `VITE_*`
value baked in at build time.

**Decision.** No secret may exist in the client, in the repo, or in a build-time
environment variable. The Supabase anon key ships because it is designed to,
and it is safe *only* because row-level security enforces access. Therefore:

- Every table enables RLS in the same migration that creates it.
- Every policy is reviewed as public-facing security, not as a convenience.
- Square, Google and Resend credentials live in Supabase edge function secrets
  and are never referenced from `src/`.
- Helper functions used by policies live in the `private` schema
  (see 0005), not `public`.

---

## 0004 — Display type is a serif, not the grotesque the brief assumed

**Date:** 2026-09-11 · **Status:** Superseded by 0016

**Context.** §3 of the brief specified "a tight geometric or grotesque sans in
uppercase" for display type. The actual wordmark is a high-contrast Didone
serif — the `BEEZY` lettering has strong thick/thin modulation and bracketed
serifs. A grotesque heading sitting under that logo reads as a different brand.

**Decision.** Playfair Display (a Didone with similar contrast) for display
and headings; Inter Tight for UI, body and numerals. The all-caps wide-tracked
voice from the site is preserved in the `eyebrow` style, which is where the
brief's instinct was actually pointing.

**Revisit if** we license the wordmark's actual typeface, which would be a
straight substitution in `tokens.ts`.

---

## 0005 — RLS helper functions live in a non-exposed schema

**Date:** 2026-09-11 · **Status:** Active

**Context.** `is_staff()` and `is_owner()` are called from policy expressions.
Placed in `public`, Supabase exposes them over PostgREST at
`/rest/v1/rpc/<name>`, callable by `anon` — which the security linter flagged.

Revoking `EXECUTE` is not available to us: policy expressions are evaluated as
the querying role, so revoking would break every policy that calls them.

**Decision.** Migration `0002` moved them, plus the trigger functions, into a
`private` schema. PostgREST only routes schemas in its exposed list, so they
remain callable from policies and unreachable over the API. Every function
also sets `search_path = ''` and fully qualifies its references, so a caller
cannot shadow the objects it resolves.

Policies are additionally scoped with `to authenticated` / `to anon` so an
unauthenticated request is rejected before the expression is evaluated, and
`auth.uid()` is wrapped as `(select auth.uid())` so Postgres caches it per
statement instead of re-evaluating per row.

**Verified** by simulating `anon` and two authenticated users directly against
the database: the service menu is readable signed out, private tables return
zero rows, and one customer cannot see another's vehicle.

---

## 0006 — Precache the shell only; photography loads on demand

**Date:** 2026-09-11 · **Status:** Active

**Context.** The first build precached 4.6 MB across 63 entries — icons,
splash screens and portfolio photography. A tester installing over cellular
pays that before seeing anything.

**Decision.** `globPatterns` covers JS, CSS, HTML, fonts, the two logo
variants and three icon sizes. Splash screens are excluded because iOS loads
them from `<link>` tags at launch, outside the service worker entirely.
Portfolio photos are excluded and served by a `CacheFirst` runtime handler
instead, so they cache on first view.

Result: 291 KB precache, 32 entries.

Source images live in `assets/brand-src/` — committed, but outside `public/`
so full-resolution masters never ship. `npm run brand` generates every
published asset and never reads a file it has written, so it is safe to
re-run; CI fails if `public/` drifts from what the pipeline produces.

---

## 0007 — Fonts are self-hosted

**Date:** 2026-09-11 · **Status:** Active

**Context.** The first cut linked Inter Tight and Playfair Display from
`fonts.googleapis.com`.

**Decision.** `scripts/fetch-fonts.mjs` downloads the woff2 files into
`public/fonts/` and generates `src/theme/fonts.css`. Three reasons, in order
of weight:

1. **Offline.** A linked stylesheet is unavailable with no signal, and the app
   has to work in a driveway. Self-hosted fonts precache with the shell.
2. **Privacy.** Google Fonts logs the viewer's IP. That is a third-party data
   disclosure on both stores' privacy forms, for no benefit.
3. **First paint.** A third-party stylesheet is render-blocking on a cold DNS
   lookup.

Only latin and latin-ext subsets, and only the weights the design system
actually uses — four files, 200 KB. Shipping Cyrillic and Greek would roughly
triple that for an English-only app.

Generated output is **committed**, and the script is not part of the build:
fonts change when the type stack changes, which is rarely, and a build that
reaches the network is a build that can fail offline.

---

## 0008 — Two golds, because one of them cannot carry text

**Date:** 2026-09-11 · **Status:** Active

**Context.** The brief specifies champagne `#C9A961` as the accent and says
"never for body text". Measured, it is worse than that: 2.15:1 against the
light background, which fails AA (4.5:1) and even the 3:1 needed for large
text and for focus indicators under WCAG 1.4.11. The first build used it for
the tagline, which would have failed the Lighthouse accessibility gate CI
enforces.

**Decision.** Split the token:

- `accent` `#C9A961` — **fills only.** Badges, the active nav pill, premium
  highlights. Never lettering.
- `accentText` `#8A6D2F` — the same hue darkened to 4.67:1 on `bg` and 4.87:1
  on `surface`. All gold text, plus the focus ring.

On dark both hold `#C9A961`, which already reaches 8.8:1 on near-black.

`src/theme/contrast.test.ts` asserts every foreground/background pair in the
palette, and specifically asserts that `accent` is *not* text-safe on light —
so anyone "simplifying" by collapsing the two tokens gets a failure that
explains why they exist.

---

## 0009 — PWA installability is asserted directly, not via Lighthouse

**Date:** 2026-09-11 · **Status:** Active

**Context.** CI asserted the Lighthouse audits `installable-manifest`,
`service-worker`, `maskable-icon`, `apple-touch-icon` and `themed-omnibox`.
The first real CI run failed all five with *"is not a known audit"* — Lighthouse
removed its PWA category in v12, and those audits no longer exist. The app was
fine; the config was asserting against a deleted API.

**Decision.** Do not pin CI to an end-of-life Lighthouse to keep a deprecated
category alive. Instead `scripts/check-pwa.mjs` asserts the invariants against
the built `dist/` directly, and Lighthouse keeps doing what it is still good
at — performance, accessibility (an error gate at 0.95), best practices.

The direct check is better than the audit it replaces: it verifies that every
icon the manifest *declares* actually shipped (a declared icon that 404s makes
the install prompt fail silently), that `start_url` is inside `scope`, and that
`404.html` matches `index.html` for the Pages SPA fallback — none of which the
old audit covered. It names the exact missing file when it fails.

**Verified** by deliberately breaking the manifest and confirming the script
fails with the right messages and a non-zero exit.

---

## 0010 — Pages must deploy from Actions, never from a branch

**Date:** 2026-09-11 · **Status:** Active

**Context.** With the repository's Pages source set to *Deploy from a branch*,
GitHub runs its own `pages build and deployment` workflow that publishes the
**repository root**. The root contains Vite's development `index.html`, which
references `/src/main.tsx` — a file that exists only in source form and 404s
when served. The result is a mounted-nothing page: no CSS, an empty `#root`,
and `color-scheme: light dark` painting it black in a dark-mode browser.

That is precisely what the first live load showed, while the app's own deploy
job reported success — two deployment mechanisms writing to the same site.

**Decision.** The Pages source must be **GitHub Actions**. This is a
repository setting, not a file, so it cannot be enforced in the repo; it is
recorded here and in the README so the symptom is diagnosable in seconds next
time rather than mistaken for an application bug.

**Symptom to recognise:** a black or blank page at the Pages URL, plus a
`pages build and deployment` run in the Actions tab. That workflow only exists
when the source is set to a branch.

---

## 0011 — The Pages base path is derived from the repo name, never typed

**Date:** 2026-09-11 · **Status:** Active

**Context.** The base path was written by hand as `/Beezy_App/`, matching how
the project is capitalised in prose. The repository is `beezy_app`. GitHub
Pages serves a project site at `/<repo>/` and **those paths are
case-sensitive**, so the deployed `index.html` asked for
`/Beezy_App/assets/index-*.js` on a site rooted at `/beezy_app/`. Both the
script and the stylesheet 404'd.

That produced the 0010 fallback screen on a deployment where the Pages source
was already set correctly and the build had in fact shipped — so the fallback
named a cause that was not the real one. Every layer agreed with itself and
was wrong together: the base fed the manifest `scope`, `start_url` and the
service worker scope, so `check:pwa` validated a self-consistent build, and
the Lighthouse job copied `dist/` into `site/Beezy_App/` before auditing it.
CI was green and the deploy job reported success.

**Decision.** `vite.config.ts` derives the base from `GITHUB_REPOSITORY`
(`/${repo}/`), falling back to `/beezy_app/` for local builds. `BASE_PATH`
still overrides it for the eventual custom domain. The Lighthouse job takes
its directory from `github.event.repository.name` rather than a typed literal,
so the audited layout cannot disagree with the built one.

`scripts/check-pwa.mjs` asserts the manifest `scope` equals `/<repo>/`
whenever `GITHUB_REPOSITORY` is set and `BASE_PATH` is not. This is the check
that would have caught the bug: it is the only one that compares the build
against something outside itself.

**Why a check and not just a fix.** The failure is invisible to every
self-consistent test — the build, the PWA audit and the deploy all pass. Only
a comparison against the real repository name can fail.

**Verified** by building with `BASE_PATH=/Beezy_App/` and confirming
`check:pwa` exits non-zero naming the mismatch, then building normally and
loading the result in a browser under `/beezy_app/`: the app mounts, the boot
fallback is absent from the DOM, and no request 404s.

**Revisit if** we move to a custom domain, where the base becomes `/` and the
repo-name check is skipped by the `BASE_PATH` override.

---

## 0012 — The shell is built on fixtures, and says so on screen

**Date:** 2026-09-14 · **Status:** Active (role switcher removed in Phase 3, see 0021)

**Context.** The whole app needed to be walkable before any third-party
integration existed, so every screen could be judged as a product rather than
imagined from a plan.

**Decision.** `src/core/fixtures.ts` holds demo data shaped exactly like the
Supabase schema, so swapping an array for a query is a per-screen change and
no component moves. Real prices and real service copy, because a shell built
on lorem ipsum cannot be evaluated.

Two things are deliberately *not* faked:

- **Pricing is real.** `src/core/pricing.ts` is the production engine, tested
  against the published menu. The running total, the size band, the deposit
  and the job duration on every screen are computed, not typed in.
- **Anything unwired says so.** The `DemoNote` component marks surfaces that
  are demo-only and names what they are waiting on. A shell that looks
  finished but silently does nothing is worse than an obvious placeholder.

A `RoleSwitcher` in the More sheet stands in for sign-in so both shells can be
browsed. It disappears when auth lands: role will come from the profile and
`devMode` goes false.

---

## 0013 — Money is set in the numeric face, not the display serif

**Date:** 2026-09-14 · **Status:** Active

Prices were picking up `.font-display` to get heading size, which put them in
Playfair — a Didone with no tabular figures. A column of prices in it does not
align, and the glyphs read as a different voice from the rest of the UI.

`.money` sets the numeric family at heading scale with `tabular-nums`. The
display serif stays for headings and for the referral code, which is a code
rather than an amount.

---

## 0014 — Sheets use a denser glass than the nav capsule

**Date:** 2026-09-14 · **Status:** Active

The nav capsule at 68% opacity reads as depth: it is small, and content
passing under it is the effect. A full-height sheet at the same value let the
page behind collide with the sheet's own section labels — "BEEZY" landing on
top of a membership card.

`glassSheet` (93% light / 94% dark) is the sheet material; `glass` stays the
capsule material. Both degrade to a solid surface under Reduce Transparency
and where `backdrop-filter` is unsupported.

---

## 0015 — A screenshot tour is part of the test suite

**Date:** 2026-09-14 · **Status:** Active

**Context.** Unit tests cannot see a route that resolves to nothing, an asset
that 404s only under a nested path, or a chart that renders empty.

`scripts/tour.mjs` walks every screen in both themes at phone size, and walks
the booking flow by clicking through all seven steps. It fails on a page error,
a failing subresource, a redirect, or a page where `#root` never mounted.

**It has already paid for itself.** In its first two runs it caught:

1. **Relative icon hrefs.** `./favicon.png` resolves against the *current* URL,
   so on `/beezy_app/admin/jobs/bk-202` it asked for
   `/beezy_app/admin/jobs/favicon.png`. Worse than a missing favicon: iOS would
   have had no icon when adding to the Home Screen from any nested page.
2. **A frozen booking flow.** `BookLayout` selected `quote` and `canAdvance`
   from the Zustand store — both stable function references, so the component
   never re-rendered. The running total and the Continue button would have sat
   dead while the customer filled the flow in.
3. **An empty revenue chart.** Percentage bar heights inside an auto-height
   column resolve to zero.
4. **Ambiguous routing.** Two sibling routes both declared `path="/book"`.

A note on the harness itself: `serve` returns its own 404 page for deep links
rather than the app's `404.html`, and the tour's original "is the page nearly
empty" check was loose enough to let that pass as a rendered screen. The tour
now asserts `#root` actually mounted, and the local server runs with a rewrite
that mirrors what Pages does. A test that cannot fail is worse than no test.

---

## 0016 — Display face is Josefin Sans 300, and caps are rationed

**Date:** 2026-09-14 · **Status:** Active · Supersedes 0004

**Context.** Playfair read cheap in place. The reasoning in 0004 was right
about the pairing logic and wrong about the conclusion: free Didones have
clumsy thick/thin transitions at display sizes, and setting one *underneath* a
Didone wordmark made the headings compete with the mark rather than support it.

**Decision.** Josefin Sans 300 — a light art-deco geometric. It contrasts with
the wordmark instead of imitating it, which is the standard luxury pairing: the
mark stays the ornamental element and the headings get out of its way. Chosen
from a rendered comparison of fourteen faces across two rounds
(`scripts/font-trial.mjs`), judged in the real app rather than as specimens.

**Caps are rationed to screen titles.** `.display-caps` is 26px at 0.09em and
is used for the screen title and nothing else; longer headings stay mixed case.
Uppercase everywhere would put screen titles, section labels and card headings
into one treatment at three sizes and flatten the hierarchy, since `.eyebrow`
is already uppercase. Record names stay mixed case at any size.

Screen titles wrap rather than truncate — verified across every admin screen:
no overlap with the brand mark, no horizontal overflow, tallest header 135px.

**A note on the trial that produced this.** The first two rounds were invalid.
Google-hosted fonts registered no faces in this environment, so every candidate
rendered as the same fallback and only the per-candidate weight and tracking
differed; two shots came out byte-identical, which is what gave it away.
`document.fonts.check()` had returned true for all of them. The harness now
self-hosts each candidate and measures rendered text width against the generic
fallback, because an API that reports success for a font that never loaded is
worse than no check at all.

---

## 0017 — The screenshot harness proves the glass is blurring before it captures

**Date:** 2026-09-14 · **Status:** Active

**Context.** Headless Chromium, launched plainly, renders `backdrop-filter` as
a no-op. Nothing reports it. `getComputedStyle` still returns
`blur(36px) saturate(1.5)`, the translucent fill still paints, and the result
looks entirely plausible — a pale wash sitting over the content. The one thing
missing is the blur.

That means every screenshot this repo has produced, from the first tour
onward, showed the Liquid Glass surfaces *without their glass*. Every
judgement made from those images — the fill opacities, the rim values, whether
a nav label survives a photo scrolling underneath — was made against a render
missing the effect being judged.

**Decision.** All three Playwright harnesses launch through
`scripts/lib/browser.mjs`, which adds `--enable-unsafe-swiftshader
--use-gl=angle --use-angle=swiftshader` and then *measures* that the blur
composites before any screenshot is taken. The check renders 6px black/white
stripes under a pane carrying the app's own glass recipe and reads the pixels
back: a real `blur(36px)` flattens them to within a few levels of uniform grey
(measured: 5), a dropped filter leaves them fully banded (measured: 97). Over
20 throws.

`--enable-gpu` does not fix it; only the SwiftShader ANGLE backend does. Both
were measured, not assumed.

**Why it throws rather than warns.** A harness that renders glass without
glass is worse than no harness, because its output looks fine. Verified by
deliberately emptying the launch args: the tour aborts on the first check.

---

## 0018 — Every saturated colour gets a text-safe pair, and contrast is asserted per ground

**Date:** 2026-09-14 · **Status:** Active

**Context.** CI had been red on `main` for three pushes. The Lighthouse gate
(accessibility ≥ 0.95) was scoring 0.90 on two audits:

- **`color-contrast`.** `inkSubtle` was `#8E8E8E`, carrying a comment claiming
  AA "at 14px+". Both halves were wrong: 3.13:1 is below AA at any size, and
  WCAG's large-text floor is 24px, while every call site — `.eyebrow`, ListRow
  details, Stat captions, DemoNote — renders it at 12–13px. Separately, the
  status `Chip` set its 10px label in the bright fill colours: green measured
  2.21:1 on white, amber 2.05:1, red 3.42:1.
- **`aria-hidden-focus`.** The closed More sheet was `aria-hidden` while its
  contents were still in the tab order, so a keyboard user could tab into a
  drawer they could not see.

**Why the suite stayed green.** `contrast.test.ts` asserted `inkSubtle` at
AA_LARGE (3.0) only, on the strength of that same wrong comment, and never
asserted the status colours at all. A threshold is only as good as the claim
it encodes.

**Decision.**

1. **The fill/text split generalises.** `successText`, `warningText` and
   `dangerText` join `accentText`. Dark mode shares one value per hue, as it
   already did for gold.
2. **Contrast is asserted against every ground**, `surfaceAlt` included. That
   widening immediately caught two more the old suite never looked at:
   `accentText` sat at 4.43:1 on the raised surface, and the new
   `warningText` at 4.46:1. Both darkened. 82 assertions, up from 24.
3. **`inkSubtle` is now `#6E6E6E`**, nearly `inkMuted`. That collapse is
   real and is documented rather than worked around: on a near-white ground
   three visibly separated greys cannot all clear 4.5, so light mode carries
   the tertiary tone with size and weight instead.
4. **`aria-hidden` implies `inert`** on the More sheet. Per-element `tabIndex`
   had been tried and did not cover it — anything passed as `footer` brought
   its own controls, which is exactly what the dev RoleSwitcher did.

**Verified.** Lighthouse accessibility 0.90 → 1.00 against the built app, no
failing audits. The tab order was walked 60 stops with zero landing inside the
closed sheet. 82 contrast assertions, 30 PWA checks, the full tour in both
themes.

---

## 0019 — The database is kept awake by a scheduled read, outside the app

**Date:** 2026-09-20 · **Status:** Active

**Context.** A free-tier Supabase project is paused after a stretch with no
activity, and it does not restart on its own — someone has to press restore in
the dashboard. The beta's usage pattern is exactly the one that triggers this:
a handful of testers opening the app irregularly, with quiet weeks between
rounds. The failure is silent until it is loud — a tester taps the icon and
every query fails, which reads as a broken app rather than a dormant project.

**Decision.** A scheduled GitHub Actions workflow
(`.github/workflows/keep-alive.yml`) runs `scripts/keep-alive.mjs` every four
hours. It issues one unauthenticated `GET /rest/v1/services?select=id&limit=1`
and exits.

Four things about it are deliberate:

1. **It is not part of the app.** Not a module, not an import, not a build
   step. Nothing in `src/` changed to add it, so there is no code path by
   which a keep-alive failure can reach a bundle, a deploy, or a user's
   session. The app does not know it exists.

2. **It reads `services`, and adds no table.** That table already carries an
   anon-readable policy, because the service menu must be browsable signed out
   (see #0003 and `0002_private_schema_helpers.sql`). A dedicated `keep_alive`
   table — the obvious first instinct — would mean a migration and a fresh RLS
   policy granting the anon role read access to something new, which is more
   public attack surface bought for exactly the same round-trip. The cheapest
   schema change is the one not made.

3. **It has no dependencies.** One `fetch` against PostgREST is what
   `@supabase/supabase-js` issues underneath anyway, so the job is a checkout
   and a `node` invocation — no `npm ci`. A lockfile conflict or a registry
   outage cannot be the reason the database paused.

4. **It is its own workflow, not a job in CI & Deploy.** A keep-alive run never
   appears among the logs anyone reads to judge a push, and can never turn the
   deploy pipeline red.

**On "fail silently".** The script retries three times with backoff, and a
transient blip costs nothing. But a *persistent* failure exits non-zero and
turns that run red. A keep-alive that swallows its own errors is the worst
available design: the database pauses on schedule anyway and nothing ever
said so, which is the precise failure this entry exists to prevent. The
blast radius of that red run is one workflow's history and an email to the
repo owner — the app and the deploy job are untouched either way. Silent
toward users, loud toward the one person who can fix it.

**Amended 2026-09-28: every third day was not enough.** The original schedule
ran every third day. Runs on 09-22 and 09-25 both succeeded against the right
project (the log names its host and returned a row), and Supabase paused it on
09-28 regardless. Supabase does not pause on *zero* activity but on
*insufficient* activity: its docs say "typically a few user requests to the
database each day over the previous week is enough", and two reads in a week
evidently fell below that bar. The schedule is now every four hours — six
reads a day — which also absorbs GitHub's unreliable cron: the 07:17 slot was
observed starting about five hours late, and GitHub may skip scheduled runs
under load. A green keep-alive run proves reachability, not that the project
counts as active; the project's status in the Supabase dashboard is the only
real check.

**Two things that will switch this off, neither of them visible in the code.**

- **GitHub disables scheduled workflows in a repository with no commits for
  60 days.** This is the sharp edge: a project quiet enough to need a
  keep-alive is a project quiet enough to lose one. GitHub emails the repo
  admin before it happens; the fix is to re-enable the workflow in the
  Actions tab, or push anything. Worth checking on any return to a long-idle
  repo — before concluding the database pause was unexplained.
- **`schedule:` only fires on the default branch.** The workflow does nothing
  at all until it is merged to `main`, regardless of how correct it is on a
  feature branch.

**Where the credentials live, and the trap in it.** The job reads
`vars.X || secrets.X`. GitHub keeps variables and secrets one tab apart under
the same settings page, and `vars.*` reads as an empty string when the value
went into the other tab — indistinguishable from never having configured it.
Reading both removes a whole class of setup error. Either store is correct
here, because both values are public by design (#0003). Masking does not
affect the success line either way: GitHub redacts a secret's exact string,
and the line prints only the host, which is a substring of the URL and so
comes through in clear. That was measured rather than assumed — the first
green run logged the host plainly with both values in the Secrets tab.

Two separate systems also call this "secrets": Supabase's dashboard has an
edge function secret store, and values put there are invisible to GitHub
Actions. Both mistakes were made while setting this up, costing three red
runs, which is why the script's own error message now names the right store
explicitly rather than saying "repository variables".

**`deploy.yml` still reads `vars.*` alone.** *(Fixed in Phase 3: both build
steps now read `vars.X || secrets.X`, and the verify build refuses to run
with either value empty.)* If the two values live only in
the Secrets tab, its build step continues to compile with blank Supabase
config. That is currently harmless — `src/lib/supabase.ts` is imported by
nobody, so Vite drops it — but the first Phase 3 import turns it into a module
that throws at load, on a build CI calls green. Either move the values to the
Variables tab or give `deploy.yml` the same fallback before Phase 3.

**Revisit if** the project moves to a paid tier (no auto-pause, delete the
workflow), or to a host with real cron (Vercel, Supabase's own `pg_cron`),
either of which is a better home for this than a CI runner.

**Verified.** The success path was run against a stub PostgREST on loopback:
exactly one request, correct path and `apikey`/`authorization` headers, one
line of output, exit 0, no key printed. The retry-and-fail path was run twice,
against a blocked host and against a stub returning 401: three attempts, 2s
and 8s backoff, one line per retry, exit 1, and the key absent from the output
in both. Missing configuration exits 1 immediately without retrying. That the
`anon` role really can read `services` under RLS was confirmed on the live
database with `set local role anon`, which returned a row. Typecheck, lint, 82
tests, the build, 9 asset checks and 30 PWA checks were all green afterwards,
and `keep-alive` appears nowhere in `dist/`.

---

## 0020 — Role is not client-writable, the allowlist is enforced, and policies are tested in CI

**Date:** 2026-10-01 · **Status:** Active · Migration `0004_auth_go_live.sql`

**Context.** Reading the schema before switching sign-in on found that any
signed-in customer could make themselves owner:

```sql
update profiles set role = 'owner' where id = auth.uid();
```

`profiles: update own` allowed updating every column of your own row. The
`profiles: owner manages roles` policy beside it, with a comment saying role
escalation was blocked, blocked nothing — RLS policies are *permissive* and
OR together, so a second policy can only add a way in, never take one away.
Owner unlocks every staff policy in the schema. It was unexploitable only
because nobody could sign in yet.

The `tester_allowlist` table had the same shape of problem: declared in 0001
as the beta gate, consulted by nothing. Anyone who found the Pages URL could
have created an account.

**Decision.**

1. **Column privileges, not policy.** `authenticated` loses table-level
   `UPDATE` on `profiles` and gets it back on `full_name`, `phone` and
   `gallery_consent` only. Postgres checks column privileges before any
   policy runs, so `role`, `email` and `deleted_at` are unwritable from the
   client whatever the policies say. The misleading owner policy is renamed
   and re-scoped into a `staff update` policy (altered in place — see 0023
   on why nothing here is dropped) for correcting a customer's details,
   still bound by the same column grant. Role changes go through an edge
   function with the service role, as 0001 always intended.
2. **The allowlist is a `BEFORE INSERT` trigger on `auth.users`.** It aborts
   the signup inside the auth transaction: no user row, no profile, no email
   to an address that was not invited. Case-insensitive, and the table now
   only accepts lower-case addresses. A null email (phone or anonymous
   sign-in) is refused too. It fires on insert only, so taking someone off
   the list does not lock out an existing account.
   *PRE-SUBMISSION: drop the trigger and the table* (COMPLIANCE.md, 5.1.1(iv)).
3. **Policies are tested on every PR.** `supabase/tests/run.sh` applies every
   migration to a plain Postgres with a small Supabase stand-in
   (`stub_supabase.sql`: the three roles, `auth.users`, `auth.uid()` reading
   the same claim GUC, and Supabase's wide-open default grants), then runs
   `rls.test.sql` as the real roles. The `Database policies` job in CI runs
   it against `postgres:16`, and deploy now waits on it.

**Why test against default grants.** Supabase grants `anon` and
`authenticated` everything at the table level and leaves RLS to do the
work. A stub with tighter grants than production would pass the escalation
test for the wrong reason.

**Verified.** The suite fails on the pre-0004 schema at exactly the two
holes — `FAILED: uninvited signup was allowed`, and with the allowlist half
alone, `FAILED: a customer promoted themselves` — and passes with 0004.
It also asserts what must keep working: a customer edits their own name,
phone and consent, sees only their own profile and vehicles, cannot add a
vehicle to someone else's garage; staff read everything and can correct a
customer's details; signed out reads the menu and nothing else; deleting
an auth user cascades to the profile and vehicles and nobody else's.

---

## 0021 — Sign-in is an emailed code, never a link

**Date:** 2026-10-01 · **Status:** Active

**Context.** The obvious passwordless flow is a magic link. On an iPhone
with the app installed to the Home Screen, tapping that link in Mail opens
**Safari**, and a Home Screen web app has its own storage separate from
Safari's. The session lands in the browser; the installed app stays signed
out. It looks like sign-in is broken, and on iOS there is no workaround.

**Decision.** `signInWithOtp` sends a six-digit code, and the person types it
into the app that asked for it. The input is `autocomplete="one-time-code"`,
so iOS offers the code from Mail above the keyboard and most people never
switch apps. There is no separate sign-up: an invited address gets its
account on first code. `detectSessionInUrl` is off because no session ever
arrives in a URL.

The session persists through `platform.storage`, passed to supabase-js as
its `storage`, rather than supabase-js reaching for `localStorage` itself —
the native build swaps in secure storage without touching the client. The
last-read profile is cached beside it, so an installed app opened with no
signal still draws the right shell for staff.

The preview `RoleSwitcher` (0012) is gone. Role comes from `profiles` and
nothing on the client can set it. The screenshot tour signs in as each role
with `scripts/lib/fake-supabase.mjs`, which seeds a session and answers the
app's Supabase requests in the page, so it still walks every screen with
nothing reaching the network — and fails a screen on any request it did
not expect.

**Two settings outside the repo that sign-in depends on.**

- **The email template must contain the code.** Supabase's default
  *Magic Link* template sends only a link. In the dashboard, Authentication →
  Emails → *Magic Link*, the body needs `{{ .Token }}`. Without it testers get
  an email with nothing to type.
- **The built-in mailer only reaches the project's team.** Until custom SMTP
  is configured, Supabase refuses every other address with *Email address not
  authorized*, and caps sending at a few messages an hour. The app says so
  without blaming the tester. This is the same blocker as *Open — Outbound
  email sending domain* below, pulled forward from Phase 4: testers cannot
  sign in until it is resolved. For a closed beta, the Gmail account's own
  SMTP (an app password on `beezyluxurydetailing@gmail.com`) is a workable
  bridge — mail sent through Google's servers as the Gmail address passes
  DMARC, which a third-party sender using that address does not.

**Revisit when** Sign in with Apple and Google are added (COMPLIANCE.md,
4.8): those are redirect flows with the same Safari problem, and want a
native build or a popup flow tested on an installed iPhone first.

---

## 0022 — Account deletion is an edge function that can only delete its caller

**Date:** 2026-10-01 · **Status:** Active · `supabase/functions/delete-account`

**Context.** Both stores require in-app deletion. The client cannot delete
an `auth.users` row, by design, and the service role key that can must
never ship (0003).

**Decision.** `delete-account` takes no parameters. It resolves the user from
the caller's own bearer token (`auth.getUser()`, which Auth validates), then
deletes exactly that user with the service role. Foreign keys do the rest:
`profiles` cascades from `auth.users`, `vehicles` from `profiles` — asserted
in `rls.test.sql`. There is no request field naming a user, so there is no
way to ask it to delete someone else.

It refuses the **owner** account with a 409 and a reason the app shows
verbatim. The owner is the business; deleting it from a phone would leave
the portal with nobody able to restore access. Ownership moves first.

Since 0005 it also anonymises completed bookings, deletes the rest, and
removes the user's photo files before deleting the account (0023, item 7).
`payments` (Phase 4) must join the anonymised set when it arrives.

Reached from ••• → Profile & account → Delete account, with an inline
confirmation that states what goes and what is kept. On success the app
clears the session and the profile cache and lands on the signed-out home.

**Verified** in the built app against stubbed responses: a customer's
deletion calls the function once, clears every `sb-*` key and the profile
cache, and lands signed out; the owner's is refused with the reason shown.

---

## 0023 — Bookings are requests, the database polices their shape, and photos stay private

**Date:** 2026-10-01 · **Status:** Active · Migrations `0005_bookings_photos.sql`, `0006_fk_indexes.sql`

**Context.** Phase 3 ends with the customer side on real data: a garage that
saves, a booking that reaches Beezy, condition photos that upload. Payments
are Phase 4, so a booking made now cannot hold a deposit.

**Decisions.**

1. **A booking is a request until Beezy confirms it.** It is inserted as
   `requested`; staff confirm or decline from a *Requests* section on Today
   (the only live part of the admin portal until Phase 5). The flow's sixth
   step is *Review*, its button says *Send request*, and the last screen says
   *Request sent* — not "You're booked", which would be untrue without a
   deposit or a calendar.

2. **The shape of a customer's write is checked by a trigger, not a policy.**
   Policies pin ownership. `private.guard_booking_write()` checks what a
   policy cannot compare: a new booking must be `requested`, in the future,
   for a car in the customer's own garage, for active services, with no
   final price or Square id. On update, a customer may change `status` to
   `cancelled` from `requested`/`confirmed` and nothing else — every other
   column is compared old-to-new as JSON. Nobody on the client may delete a
   booking; it is cancelled. Staff and the service role pass straight
   through.

3. **The stored price is the customer's estimate, not a charge.** The quote
   is computed on the device by `src/core/pricing.ts` and saved with its line
   items, so the review screen, the booking and Beezy's view agree. A
   modified client could save a lower estimate; the trigger cannot re-run the
   TypeScript pricing engine. That is acceptable only because nothing is
   charged from it. **Phase 4's deposit function must recompute from
   `services` server-side and refuse a mismatch** before taking money.

4. **Vehicle text is frozen onto the booking.** `vehicle_label` ("2023
   Porsche Macan") is written at booking time and `vehicle_id` is
   `on delete set null`, so removing or editing a car never rewrites history.

5. **Photos are private, foldered, and shrunk on the phone.** Bucket
   `photos` is private (signed URLs, one hour), JPEG/WebP, 5 MB ceiling.
   Objects live at `<owner>/<booking>/<file>` and storage policies check the
   first folder against `auth.uid()`. The camera adapter resizes to 1600px
   and re-encodes before upload — about 200 KB instead of 3–6 MB against a
   1 GB free tier — which also strips the original's EXIF, so a customer's
   own photo does not publish their home coordinates. Customers may add only
   unpublished `condition` photos to their own bookings.

6. **Invites carry the role.** `tester_allowlist.role` is applied by the
   signup trigger, so the first owner exists the moment they first sign in
   with nobody running SQL afterwards. Only the owner may invite `admin` or
   `owner`; an admin inviting a second address as owner would be the 0004
   hole one table over. Trey's invite is `owner` until ownership passes to
   Brandon.

7. **Deleting an account keeps the invoice, not the person.** A `before
   delete` trigger on `profiles` anonymises complete/paid bookings (customer,
   vehicle, street address, coordinates, gate code and notes cleared; city,
   ZIP and money kept) and deletes the rest, whose photos cascade. Because it
   is on `profiles`, no deletion path — app, dashboard, SQL — can skip it.
   `delete-account` does the same steps explicitly and also removes the
   user's storage folder, which no foreign key can reach.

**Applying it, and what is still outstanding.** The Supabase MCP connector
holds any statement that drops an object or deletes rows for an
interactive confirmation, which a remote session cannot give; the call
times out after 60s and nothing is applied. 0004 was therefore written with
`alter policy … rename` instead of drop-and-create (it had never been
applied, so editing it was safe), and 0005 was applied in six parts — the
`bookings_photos_1…6` entries in the project's migration history. Part 7,
the anonymisation trigger, contains a `delete` and is **still to be run by
hand in the SQL editor**. Until it is, in-app deletion is still correct
(the function does the work); only a deletion made from the dashboard
would skip anonymisation.

**Advisors after applying:** security clean. Performance flagged two
unindexed foreign keys (fixed by 0006) and "multiple permissive policies"
— the deliberate own-row-plus-staff pattern used on every table. At this
size it costs nothing; collapsing each pair into one `or` policy is a
mechanical change to make if the tables grow.

**Verified.** `rls.test.sql` now also covers: invite roles applied at
signup, an admin unable to invite an owner, a customer requesting and
cancelling their own booking, and refused — self-confirming, booking for
someone else, booking someone else's car, an unknown service, a past time,
repricing, repricing while cancelling, and deleting; staff seeing and
confirming every booking; storage uploads outside your own folder refused;
photo rows for someone else's booking, published, or of kind `after`
refused; account deletion keeping a paid booking anonymised with its money
intact, deleting an upcoming one and its photos, and touching nobody
else's. A mutation check confirmed the repricing assertion fails when the
guard's column comparison is removed. In the browser, the tour walks the
booking flow with real image files through the camera adapter and asserts
the request carries a price and no status, and that both photos upload.

---

## 0024 — Two lines of business behind one front door

**Date:** 2026-10-30 · **Status:** Active · No migration · The coming-soon page in 4 became the preview in #0025

**Context.** Beezy is adding a chauffeur service alongside detailing. The
scope is in the proposal written on 2026-10-30: a customer builds a
trip stop by stop, sees a live estimate, requests it, and it lands on the
same Google Calendar and the same Today as detailing. The question for this
first step is how to split the app.

**Decisions.**

1. **One app with a front door, not two apps.** Two codebases would mean
   auth, RLS, CI, the design system and deploys twice, permanently. Two
   installable icons from one codebase (a second manifest and start URL)
   stays open for the store submission in Phase 8 if Brandon wants
   Chauffeur to have its own listing; nothing here prevents it.

2. **`/` is a launch route.** Staff go to Today. A customer who has chosen a
   line before goes straight back to it; anyone else sees the door. `/choose`
   always shows the door, and is reached from a pill on Detailing's home and
   a row in More. Signed out sees the door too: browsing stays public
   (guideline 5.1.1(iv)).

3. **Detailing kept its paths; only its home moved, to `/detailing`.** The
   proposal said "everything under `/detailing`". That would have rewritten
   every link, guard and tour entry, and broken bookmarks and installed
   copies, for no visible gain. Chauffeur gets `/chauffeur/*`, so
   `lineForPath()` in `src/core/lines.ts` can still tell the two apart.

4. **The choice is remembered on the device, not the profile.** It is a
   convenience like the theme (`beezy.line` in platform storage), and a
   signed-out visitor has one too. **A placeholder line is never
   remembered**: until Chauffeur's screens exist, choosing it shows a
   coming-soon page and the next launch shows the door again, rather than
   dropping the customer onto a dead end every time.

5. **No server-side change yet.** The `business_line` enum, `trips`,
   `trip_stops`, `fleet_vehicles` and `rate_cards`, with their RLS and
   tests, arrive with step C3, when the rate card and fleet are known.

**Verified.** Unit tests cover which line a path belongs to and that a
placeholder or garbled stored value never reopens. The tour adds the door
signed out, the door signed in, Detailing's home at `/detailing`,
Chauffeur's placeholder, and an owner opening `/` and landing on Today. It
passes in both themes, booking flow included.

---

## 0025 — Chauffeur ships as a preview on sample rates

**Date:** 2026-10-30 · **Status:** Active (step C2) · No migration

**Context.** Trey asked to see the chauffeur trip builder in the real app,
not only in the proposal's demo. Rates, vehicles and permits are not known
yet, so real requests (step C3) cannot be built.

**Decisions.**

1. **The builder works end to end on fixtures.** Trip type, date and time,
   an itinerary of up to eight stops, passengers and bags, vehicle class,
   extras, a live estimate and a review with every line explained. The
   pricing is pure code in `src/core/trips.ts` with unit tests, so C3 moves
   the numbers into `rate_cards` and an edge function without rewriting the
   rules.

2. **Every rate is a placeholder, and the screens say so.** Same rule as
   the shell on fixtures (#0012): a `DemoNote` on Home, Build and Review,
   and the door labels Chauffeur *Preview*.

3. **Review does not pretend to send.** Its button reads *Requests open
   soon* and is disabled. A fake *Request sent* would tell a tester Beezy
   had their trip when it did not. Nothing is saved; a reload starts a
   fresh draft.

4. **Open signed out.** Nothing is stored or sent, so there is nothing to
   guard (guideline 5.1.1(iv)). Sign-in will be required at *Request*, as
   detailing requires it at booking.

5. **Places come from a short list plus typed addresses** until the
   `places` edge function exists, so no Maps key ships in the public bundle
   (#0003).

6. **Chauffeur has its own tabs and More**, picked by `lineForPath()` in
   the shell: Home, Book, Trips, Places. Detailing's plan, invoices and
   referrals stay out of Chauffeur's More until trips are real. Chauffeur
   is still never remembered as the launch line (#0024).

**Verified.** 12 unit tests on pricing and trip rules (minimum hours,
stops included by the hour, flat airport fare doubled for a return, no
gratuity on extras, every cent itemised, the smallest vehicle that fits,
after-hours window, past times and missing flights refused). The tour
screenshots all five Chauffeur screens in both themes and walks a trip: a
missing flight blocks Review, adding a stop changes the estimate, seven
passengers moves the vehicle to the Sprinter, Review carries the flight and
the same total, and its request button is disabled.

---

## 0026 — Beezy's real rules, and the database refuses a double booking

**Date:** 2026-12-23 · **Status:** Active · Migration `0007`

**Context.** Brandon answered the questions in the ledger: a printed menu
with price ranges, hours of 7 to 5 Monday to Saturday, 20 minutes between
jobs, no travel fee in New Orleans, Metairie, Kenner and Luling and $45
elsewhere. He keeps an Apple calendar shared with his employees, and wants
customers to see what is taken so nobody overbooks.

**Decisions.**

1. **A quote never leaves the published range.** The size and condition
   multipliers produced $90 to $248 for a wash printed as $100 to $130. They
   still decide where in the range a job falls, clamped per service.
   Services with no published ceiling (`max_price_cents` null) keep the
   multipliers and a floor. Pet hair and sand stay as separate lines on top;
   Brandon has not confirmed those amounts, nor the 20% deposit.

2. **Overlap is an exclusion constraint, not a check.** Two customers
   sending the same slot in the same second both pass any check that reads
   first. `requested` holds the time as well as `confirmed`, or two requests
   could still collide; declining or cancelling frees it.

3. **One job at a time.** Brandon has employees, so this may be too strict.
   It is the safe default: the failure is a missed slot, not two customers
   promised the same hour. Running crews in parallel means adding a crew to
   the booking and to the constraint. Waiting on Brandon.

4. **Customers learn when Beezy is busy and nothing else.** `busy_times()`
   returns start and end. Names, addresses and services stay behind RLS.

5. **Travel goes by the town typed.** No maps provider or key. Towns between
   the four, like Gretna or Harahan, are charged, which is what Brandon's
   words say taken literally. Waiting on him to confirm.

6. **Hours are checked in New Orleans time, in both places.** The app offers
   slots (`src/core/schedule.ts`) and the guard trigger refuses others. Staff
   may book outside them. A job longer than ten hours starts at 7.

7. **Screens that showed one person's fake data as everyone's are gone:**
   invoices, referrals, notifications, and the membership plan, now *Monthly
   detailing* with a button that texts Beezy. They return when they are real.

**Apple Calendar, next.** iCloud has no web API like Google's; the way in is
CalDAV with an app-specific password, held as an edge function secret. That
gives both directions: jobs taken by phone block times in the app, and app
bookings land on the team's calendar. Until then the app knows only its own
bookings, and says so. A public calendar link was rejected: anyone holding
it could read customers' names and addresses.

---

## 0027 — Beezy's answer reaches the customer by email, and he knows if it didn't

**Date:** 2026-12-23 · **Status:** Active · Migration `0008`,
`supabase/functions/booking-email`

**Context.** Confirming a booking told the customer nothing; Beezy had to
remember to text them.

**Decision.**

1. When staff confirm, decline or cancel, the app changes the booking and
   then calls `booking-email`. The booking change never depends on the email.
2. The function takes a booking id and nothing else. Recipient and wording
   come from the database, and only staff may call it, so it cannot be used
   to send anyone anything else.
3. Each status is sent once. `bookings.emailed_status` is claimed before
   sending, so two taps or two owners send one email; a failed send gives
   the claim back. Customers cannot set it, or the app could tell Beezy they
   were emailed when they were not.
4. If the email does not go out for any reason, including the sender not
   being set up, the app says so and offers a text button.
5. Gmail over SMTP on port **465**: Supabase edge functions cannot reach 25
   or 587. `SMTP_USER` and `SMTP_PASS` are edge function secrets, separate
   from the sign-in email settings. Replies go to Beezy's own Gmail.
6. A status change applies only from the status on screen, so confirming
   cannot revive a booking the customer cancelled a moment earlier.

**Not done.** No email to Beezy when a request comes in, no reminder the day
before, and no retry button: he texts instead.

**Verified** by running the function against a stand-in Supabase and mail
server: forged token, customer caller, missing secrets, refused login, two
calls at once, confirm then cancel. The first real
confirmation went out through Gmail and arrived on 2026-12-23.

---

## 0028 — Two trucks, days off, and no deposits

**Date:** 2026-12-23 · **Status:** Active · Migration `0009`.
Supersedes #0026 items 3 and 5 and its 20% deposit.

**Context.** Brandon's second round: two trucks from 2 January 2027, so two
jobs at once; no travel fee in Jefferson, Harahan, Gretna or Destrehan
either; no deposits; $140 for monthly clients; off all big holidays. Clay
bar, headlight, ceramic, pet hair and sand prices confirmed as they were.

**Decisions.**

1. **Every booking is on a truck**, and the no-overlap rule is per truck. A
   trigger picks the first free one, one booking at a time, so two people
   booking at once get a truck each rather than one refusal. Which crew does
   which job stays Beezy's call; the app does not show the number. A third
   truck means changing `private.trucks_on()` and `trucksOn()` together.
2. **A time is open only if one truck is free for the whole job.** Counting
   how many jobs overlap is not enough: a truck free for the first half and
   another for the second is not a truck.
3. **Days off are rows, not code** (`closed_days`), so a holiday week can be
   added without a release. Brandon said "all big holidays" without naming
   them. Seeded: New Year's Day, Mardi Gras, Memorial Day, 4 July, Labor
   Day, Thanksgiving, Christmas. **Our reading; waiting on him.** There is
   no screen for it yet.
4. **No deposit anywhere in detailing.** `bookings.deposit_cents` is kept
   and written as 0. The Chauffeur preview still shows one; that line is
   not open and was not part of the question.
5. **$140 is shown, not sold.** Monthly detailing is still arranged by text.

**Verified:** eight simultaneous requests for one slot, two got in, one per
truck.

---

## 0029 — The Express Wash is $140 flat

**Date:** 2026-12-23 · **Status:** Active · Migration `0010`.
Amends #0026's price ranges.

Brandon: "I'm just trying to stick at $140 all the time now." One-off and
monthly are the same wash at the same price, whatever the car or condition.
A flat price is a range whose top equals its floor, so nothing else changed.

**Open.** The Luxe Wash still starts at $140, so on a small car the bigger
wash costs the same as the Express. Raised with Trey; his menu to settle.

---

## 0030 — Beezy's Apple calendar, both ways

**Date:** 2026-12-23 · **Status:** Active · Migration `0011`, edge function
`calendar-sync`. Carries out #0026's plan.

**Context.** Brandon runs the business from one Apple calendar: only jobs,
regulars as repeating events, ceramic coatings as all-day ones. Until the app
reads it, a customer can book over a phone job.

**Decisions.**

1. **No timer.** The app calls the function when someone opens the time step,
   when staff open Today or Integrations, and after any booking changes. That
   is every moment freshness matters. It goes to Apple at most once a minute,
   sooner only if a booking is waiting and the last try worked.
2. **Every event is a job on one truck.** Timed events take their time,
   all-day ones 7 to 5 on each day. Events marked Free, or cancelled, take
   nothing. More jobs than trucks is allowed: his calendar is never refused.
3. **Only times come in.** Titles and notes are never stored or logged.
   Customers cannot read the table; they see busy times as before.
4. **What goes out is for the crew**: service, name, phone, address, vehicle,
   gate code and parking. No prices, since the calendar is shared.
5. **The app owns bookings, the calendar owns phone jobs.** Dragging an app
   booking in the calendar blocks the new time as well but does not move the
   booking; deleting it there does not cancel it. The event says so. Moving
   bookings from the calendar would change a customer's time without telling
   them.
6. **A failed sync keeps the last good copy** and shows staff why on Today.
   Apple revokes app passwords when the account password changes, so this
   will happen one day.
7. **Brandon's own Apple account**, by app-specific password held as a
   Supabase secret (`ICLOUD_USER`, `ICLOUD_PASSWORD`, and `ICLOUD_CALENDAR`
   if he has several calendars).

**Verified** against a real CalDAV server (Radicale) and a real Postgres:
repeats, moved and deleted visits, all-day jobs, confirm, cancel, account
deletion, a wrong password, simultaneous calls, and the server going down.
**Not yet against iCloud itself**; that needs Brandon's password.

---

## Open — Nav labels fail AA over photography

**Date:** 2026-09-14 · **Status:** Open, found by #0017

The first honest render of the nav capsule — blur actually compositing —
measured the tab labels over a bright vehicle photo scrolling underneath:

| Label | Light | Dark |
|---|---|---|
| Home / Book / Garage / More | 2.90 – 3.16 | 4.41 – 4.63 |
| Gallery (active, gold) | 2.70 | 3.77 |

AA needs 4.5. Light mode fails on every label; dark is borderline and fails on
two. This was invisible for as long as the harness was dropping the blur,
because an unblurred backdrop kept far more of the fill's own lightness.

**Raising the fill will not fix it.** A muted grey label sits near the middle
of the luminance range, so it collides with any mid-tone backdrop; reaching
4.5 against a blurred mid-grey photo needs the fill at roughly 86%, which is
frost, not glass — and the brief is explicit that the bar is never opaque.
The variable that actually moves the number is the label colour: over an
arbitrary photo the inactive label needs to be around `#2E2E2E` in light mode,
and the active gold around `#5C4718` — well past where #0018 already took
`accentText`, which is as dark as that token can go before it stops
reading as gold at all.

That trades directly against the design intent recorded on the `navLabel`
token — that this is the one label in the app meant to be quieter than the
thing it labels. It is a real tradeoff and wants a decision, not a unilateral
retune. Left open deliberately.

---

## Open — Outbound email sending domain

**Date:** 2026-09-11 · **Status:** Blocked, **now needed by Phase 3** (sign-in codes, see 0021)

Resend/Postmark verify *domains*, and we do not own `gmail.com`, so
`beezyluxurydetailing@gmail.com` cannot be a verified sender. Mail sent as
`@gmail.com` from third-party infrastructure fails DMARC alignment and lands
in spam.

The intended fix was to send from `beezynola.com` with `Reply-To` the Gmail
address, but we do not control that domain's DNS. Options, in preference
order:

1. Get DNS access to `beezynola.com` from whoever registered it (likely
   Brandon, via Squarespace). Cheapest and best for brand continuity.
2. Register a dedicated domain for the app (~$12/yr) and send from there.
   Also gives us a custom Pages domain, which removes the `/beezy_app/`
   base path.
3. A provider offering single-sender verification without DNS. Works, but
   deliverability is materially worse and it cannot be fixed later without
   changing the sending address on customers.

Was not blocking any earlier phase. Since Phase 3 it is: Supabase's built-in
mailer delivers only to the project's team, so testers cannot receive a
sign-in code until custom SMTP exists. 0021 describes a Gmail-SMTP bridge
for the closed beta that does not foreclose options 1 or 2.
