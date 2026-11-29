# מניות — Project Guide for Claude

Read this first. It tells you what this project is, how it ships, and the
conventions to follow, so a session started from a phone with no prior context
can make a change correctly on the first try.

## What this is

A Hebrew, right-to-left, mobile-first **PWA** for tracking a personal portfolio
of US-listed stocks. Prices update by themselves, each holding can carry an
upper and a lower price alert, and the app shows when each company next
reports earnings. A holding with **zero quantity is a watch-only entry**: it
gets alerts and statistics but is kept out of the portfolio totals.

**Live URL:** https://talfarage3331.github.io/menayot/

## How the owner works

The owner (Tal) gives instructions from a phone, away from a computer. He does
not run commands, read diffs, or open a terminal. So:

- **Do the whole job yourself** — change the code, build it, verify it, commit,
  push to `main`. He has given standing permission to push to `main`; never
  hand back a command for him to run.
- **End every change with the live URL** so he can tap it and check.
- **Verify before claiming success.** Run `npm run build` and `npm run lint`,
  and drive the real UI with Playwright (see "Verifying"). Do not say something
  works because the code looks right.
- **The Hebrew must be correct.** He has asked for this explicitly, and it is
  the thing that breaks most often. See "RTL and Hebrew" below.
- Prefer finishing over asking. Ask only when a wrong guess would mean throwing
  the work away.

## Stack

- **Vite 8** + **React 19** + **TypeScript**
- **Tailwind CSS v4** via `@tailwindcss/vite`. There is no `tailwind.config.js`;
  design tokens live in the `@theme` block at the top of `src/index.css`.
- **vite-plugin-pwa** for the manifest and service worker.
- No router, no state library, no backend server. Keep it that way.

## How prices work, and why

Everything is USD. Every instrument tracked is US-listed and quoted in dollars,
so there is no currency setting and no exchange rate anywhere. Do not add one
without also adding a real FX source.

The quote provider sends **no CORS headers**, so the browser cannot call it.
The way round that, without any paid service or extra account:

1. `.github/workflows/prices.yml` is triggered every 30 minutes while US
   markets are open and then loops, calling `scripts/fetch-prices.mjs` six
   times five minutes apart. See "GitHub's scheduler is the weak link" below
   for why it is built that way.
2. That script reads `scripts/universe.json`, fetches quotes 20 symbols at a
   time (the upstream limit), and writes `prices.json`.
3. The workflow **force-pushes that one file to the `data` branch**, replacing
   it each run so the repository does not grow by a commit every 5 minutes.
4. The app reads it from `raw.githubusercontent.com`, which *does* send
   `access-control-allow-origin: *`.

### The earnings calendar — built, wired, and NOT currently fed

The app reads an `earnings.json` from the `data` branch and shows the next
report date, its EPS forecast and market cap. All of that works. **No such
file is being produced**, so the earnings parts of the UI simply do not appear.
This is the honest state of things; do not describe the feature as working.

`scripts/fetch-earnings.mjs` and `.github/workflows/earnings.yml` exist and are
correct, pointed at Nasdaq's keyless calendar. Its schedule is switched off
because that source **refuses datacenter addresses**: a GitHub runner fetched
0 of the days it asked for, exactly as the development container did. This was
confirmed from a CI log, not guessed.

What was tried, so it is not tried again:

- **Nasdaq's calendar** — keyless and perfect in shape (date, pre/post market,
  EPS forecast, market cap), but blocked from any cloud address. A browser or a
  home connection gets a 200 in two seconds.
- **The quote provider's own fundamentals endpoint** — answers 401 without a
  session token. Obtaining that token means working around an access control,
  so it was not pursued.
- **SEC EDGAR** — answers 403 "Request Rate Threshold Exceeded" on the very
  first request from this container, which is shared-IP reputation rather than
  anything this project did.

Three independent sources, all refusing cloud egress. Treat "a free financial
API will work from CI" as false until proven otherwise on the actual runner.
- **Node's `fetch` against Nasdaq** — dies with "other side closed" after 30
  seconds where curl gets a 200 in two, which is why the script shells out to
  curl with `--http1.1` (its HTTP/2 streams abort with INTERNAL_ERROR). Keep
  that if the script is ever revived.

The remaining route is **a free API key** (Finnhub or similar — free tier, no
card): point `fetch-earnings.mjs` at it, hold the key in a repository secret,
re-enable the cron. The owner has not asked for this yet.

Until then `useEarnings` makes **one attempt per page load** and then stops, so
a missing feed costs one 404 rather than one on every refocus. Nothing else
needs changing when a feed finally appears.

Both workflows write the same `data` branch, so **each one fetches the branch
first and puts the other's file back** before force-pushing. Breaking that
would mean the 10-minute price run silently deletes the earnings file.

**To track a new symbol, add it to `scripts/universe.json`.** Nothing else.
A holding whose symbol is not in the universe falls back to a hand-typed
`manualPrice`, and the UI says so.

284 symbols are tracked, in 15 requests per run. After adding one, check the
run's log: the provider silently serves no data for a handful of perfectly
valid tickers (BK, MMC and K were removed for that reason, and neither the
batch nor the per-symbol endpoint returns them).

### GitHub's scheduler is the weak link — measured, not guessed

Over the first two days GitHub granted **3 scheduled runs out of roughly 120
requested**, and two of the three arrived hours outside the configured window.
That is not delay, it is the platform dropping the great majority of triggers
for this repository. No cron expression fixes it; `*/5` produced zero runs and
`*/10` produced three.

So the design stopped relying on trigger frequency. A run no longer fetches
once and exits: it **fetches and publishes six times at five-minute spacing**,
about 25 minutes of coverage from a single granted trigger, with a 32-minute
job ceiling and `cancel-in-progress` so a newer trigger replaces an older
loop. The ask dropped to every 30 minutes, since requests near the 5-minute
floor are dropped first. Verified on CI with `passes=2, gap_seconds=40`: both
passes fetched 284 symbols and published, "published 2 of 2 passes".

A failed pass no longer kills the run; the job fails only if every pass
failed. `workflow_dispatch` takes `passes` and `gap_seconds` so the loop can
be tested in a minute instead of half an hour.

If prices go stale again: list `prices.yml` runs filtered to the `schedule`
event and count them against what the cron asked for before changing
anything. Trigger it by hand to refresh immediately. Genuinely frequent
updates need a real scheduler, which is the same server that would solve push.

**The repository's default branch is `claude/bold-brahmagupta-b90zff`, not
`main`.** GitHub makes the first branch pushed the default, and that branch
went up before `main` existed. Scheduled workflows run from the default
branch, which is why every scheduled run reports it. Both branches are kept
identical by pushing to both, so nothing has run stale — but keep doing that,
or the schedule will silently execute old code. Only a repository setting can
change the default, which no API available here can reach.

`raw.githubusercontent.com` also caches for 5 minutes on top of all this.
`Header` always shows how stale the prices are; never present them as
tick-by-tick live.

## Push notifications — real ones, with no server and no accounts

A push message is a **signed HTTPS POST** to the browser vendor's push
service. CI can send that, so there is no server here and nothing to pay for.
What CI cannot do is *receive* anything from a browser, and that is the one
link this design cannot automate: a subscription gets from the phone into the
repository because the user copies it out of the app and pastes it into a
secret. Everything after that is automatic.

The pieces:

- `src/sw.ts` — the service worker, hand-written (`injectManifest`, not the
  generated worker) because it has to handle `push` and `notificationclick`.
  Everything above the push handler is the precaching the generator did.
- `src/lib/push.ts` — subscribe, unsubscribe, and build the block of text the
  user pastes. Holds the **VAPID public key**, which is public by design.
- `src/components/PushSetup.tsx` — the panel: enable, show the code, copy,
  link to the secrets page.
- `scripts/send-push.mjs` — runs in CI after every price fetch. Reads
  `VAPID_PRIVATE_KEY` and `PUSH_REGISTRATIONS`, compares prices to thresholds,
  sends. **Missing secrets are a no-op, not a failure** — the price pipeline
  must keep working while push is unconfigured.

Two repository secrets, both pasted by hand, neither an account:

| Secret | What it is |
| --- | --- |
| `VAPID_PRIVATE_KEY` | The signing key. Pairs with the public key in `push.ts` — **regenerate both together or nothing works.** |
| `PUSH_REGISTRATIONS` | JSON array of `{device, subscription, alerts}` straight from the app. |

De-duplication works like the in-app alerts: a crossing fires once, the side
is remembered in `push-state.json` on the `data` branch, and it only clears
when the price comes back inside the band. A `404` or `410` from the push
service means the browser discarded that subscription and the user has to
register again.

Verified end to end against a local HTTPS stand-in for the push service:
VAPID header present, `aes128gcm` payload, one notification per crossing,
none on repeat passes, a fresh one after the price returns and crosses again,
and clean no-ops for missing or malformed secrets.

**To prove a setup works, run the `Send a test push` workflow by hand.** It
sends one notification to every registered device, touches no state, and
*fails* when the secrets are missing — a test that quietly does nothing would
be worse than no test. Reach for it before debugging anything else; it tells
you in thirty seconds whether the break is in the secrets, the subscription,
or the price logic.

**This scales to the owner and anyone who pastes their own code — not to
strangers he shares the link with**, because their browsers have no way to
deposit a subscription anywhere. That still needs a server.

Two things are irreducible and should not be re-litigated:

- **Granting notification permission happens on the device.** Nobody can do
  it on a user's behalf; preventing exactly that is what the permission model
  is for.
- **Creating the repository secrets needs admin access**, which no tool
  available here has. `gh` is restricted to search in this environment.

`ntfy.sh` was tested as an account-free channel for depositing subscriptions
automatically — it does send `access-control-allow-origin: *`, so a browser
could write to it, but it answered 429 intermittently from this container on
the very first request. That makes five free services in this project
refusing or throttling cloud addresses. Do not build the registration path on
one of them.

## How in-app alerts work, and their one real limit

`src/lib/alerts.ts` compares each holding's price against its `alertLow` and
`alertHigh`. An alert fires on the **transition** into a breach: the side is
remembered in localStorage and only clears when the price returns inside the
band, so one crossing notifies once rather than on every refresh.

**These in-app alerts only fire while the app is running.** Reaching a closed
phone is what the push pipeline above is for, and it only works once its two
secrets are set. Until then, do not claim otherwise in the UI.

On iOS, notifications do not exist at all until the app is added to the home
screen (iOS 16.4+), and permission must be requested from a tap.
`NotificationSetup` explains this; keep that explanation accurate.

## Shipping

Pushing to `main` triggers `.github/workflows/deploy.yml`, which builds and
force-pushes `dist/` to the **`gh-pages` branch**. Pages serves that branch.
About a minute.

It publishes to a branch rather than through `actions/deploy-pages` on
purpose: the Actions source has to be switched on by hand in repository
settings, and the workflow token may not do it ("Resource not accessible by
integration"). Pushing a `gh-pages` branch enabled Pages by itself and needs
no setup, so the repo deploys itself from a clean clone. Do not switch this
back without checking the Pages source first.

`vite.config.ts` sets `base: '/menayot/'` because this is a GitHub Pages
*project* page. **Never hardcode a leading `/` in an asset path** — use
`import.meta.env.BASE_URL`, or the asset 404s in production while working fine
locally.

## Layout

```
scripts/
  universe.json         Symbols both feeds track
  fetch-prices.mjs      Runs on CI in a loop, writes prices.json
  fetch-earnings.mjs    Runs on CI daily, writes earnings.json
  send-push.mjs         Runs on CI after each fetch, sends price alerts
src/
  types.ts              Shared data shapes
  lib/
    money.ts            Formatting and input parsing
    portfolio.ts        Value, profit/loss, day change, allocation  (pure)
    alerts.ts           Threshold crossing detection                (pure)
    quotes.ts           Fetching the price feed, resolving a holding's price
    earnings.ts         Fetching the earnings feed; date, cap and volume text
    storage.ts          localStorage, validation, v1→v2 migration
    notify.ts           Notification permission and display
    backup.ts           Export and restore the portfolio as a JSON file
    persistence.ts      Persistent-storage request and backup staleness
    push.ts             Subscribe, unsubscribe, build the paste-in code
  hooks/
    usePortfolio.ts     Owns holdings and every action on them
    useQuotes.ts        Keeps the price feed current (timer + on refocus)
    useEarnings.ts      Loads the earnings calendar (on mount + on refocus)
    useAlerts.ts        Runs detection and raises notifications
  components/           One component per file, presentational
  App.tsx               Composition and the edit sheet's open state
  main.tsx              Mounts App inside ErrorBoundary
  sw.ts                 Service worker: precache plus the push handlers
```

`lib/` is pure and trivially testable, `hooks/` own state and side effects,
`components/` only render. Keep new code in the layer where it belongs rather
than widening `App.tsx`.

## RTL and Hebrew

The page is `dir="rtl"`. This is where bugs come from, so:

- **Ticker symbols and figures need `dir="ltr"`** on their element.
- **Free text of unknown direction needs `dir="auto"`** — company names come
  from the feed or the user and may be Latin or Hebrew. Without it, trailing
  punctuation moves: "Apple Inc." renders as ".Apple Inc".
- **Never call `Intl.NumberFormat` directly in a component.** Go through
  `formatMoney`, which formats in `en-US` on purpose: Hebrew currency output
  puts the symbol after the digits and threads invisible RTL marks through the
  string, which reorder it inside a `dir="ltr"` element.
- **No arrows in UI text.** `←` and `→` are bidi-mirrored and can render
  pointing the wrong way in an RTL paragraph. Write the word instead.
- **No invisible characters in source.** Use `\uXXXX` escapes. Scan with:
  `grep -rP '[\x{200b}-\x{200f}\x{202a}-\x{202e}\x{2066}-\x{2069}\x{feff}]' src/`
- Touch targets at least 44px tall; this is used on phones.
- Respect the safe-area insets already applied in `App.tsx` and
  `HoldingForm.tsx`.

## Data

`localStorage`, key `menayot.portfolio.v2`. No server, no account, so each
visitor's portfolio is their own and never leaves their device. `storage.ts`
migrates a v1 portfolio on first load.

If `PortfolioState` changes incompatibly, bump to v3 and migrate — do not drop
people's data.

Two things guard against losing it, since there is nowhere else it exists:

- `persistence.ts` asks for **persistent storage** on load, so the browser
  does not evict the site under storage pressure. Installed web apps are
  normally granted it; where it is refused the backup panel says so plainly
  rather than hiding it.
- The backup panel **nudges** when no export has ever been made, or none in
  30 days. Exporting or restoring records the timestamp.

`ErrorBoundary` wraps the app in `main.tsx`. A thrown render would otherwise
leave a blank page, and on a home-screen app there is no address bar to retry
from. It says the portfolio is safe and offers a reload.

## Verifying

```bash
npm run build      # tsc -b && vite build
npm run lint       # oxlint
npx vite preview --port 4173
```

Then drive it. `scripts/`-adjacent throwaway test files belong in the
scratchpad, not the repo. Mock the price feed so the test is deterministic:

```js
const { chromium, devices } = require('playwright')
const FEED = 'https://raw.githubusercontent.com/talfarage3331/menayot/data/prices.json'
const ctx = await (await chromium.launch({ args: ['--no-sandbox'] }))
  .newContext({ ...devices['iPhone 13'], locale: 'he-IL' })
await ctx.route(FEED, (route) => route.fulfill({
  status: 200, contentType: 'application/json',
  body: JSON.stringify({ updatedAt: new Date().toISOString(), count: 1, quotes: {
    AAPL: { price: 180, previousClose: 178, currency: 'USD', name: 'Apple Inc.', at: 1 } } }),
}))
const page = await ctx.newPage()
page.on('pageerror', console.log)
await page.goto('http://localhost:4173/menayot/')
await page.screenshot({ path: 'check.png' })
```

Look at the screenshot. RTL problems are visual and raise no errors.

Do not try to validate bidi by comparing a rendered string against the source
string: Hebrew letters paint right to left, so every mixed string looks
"wrong" and the check is useless. What actually breaks is a **numeric run
coming apart** — the currency symbol detaching from its digits, a minus sign
drifting across. Measure each run of digits and its attached neutrals with
`Range.getBoundingClientRect()` and assert it paints contiguously in written
order.

Note: this container's Node needs `NODE_USE_ENV_PROXY=1` to reach the quote
provider; CI does not.

## Known gaps, in rough priority order

0. **Feed the earnings calendar.** The UI is built and waiting; nothing
   produces the file. See "The earnings calendar" above for what was tried and
   the two routes left.
1. **Push for people who are not the owner, and per-user storage.** Push
   itself is built and works (see above) for anyone willing to paste their own
   code into the repository secret. Strangers who open a shared link cannot:
   a browser has no way to deposit its subscription anywhere free and
   account-less. Same for syncing a portfolio between devices.

   Both need a server. Cloudflare Workers on the free plan closes both (cron
   down to a minute, free KV or D1, no credit card). **The owner was asked and
   chose to stay without one for now**, and picked the identity model for when
   it is revisited: a random **sync code**, no email and no password. Do not
   build sign-up forms.
2. **Price history and a chart** of portfolio value over time. Would need the
   price Action to append to a history file rather than replace it.
3. **Dividends and fees** in the profit calculation.
4. **A way to request a symbol** without editing `universe.json`.
5. **Earnings beyond 45 days**, and past results rather than only the next one.
