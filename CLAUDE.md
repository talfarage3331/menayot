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

## The Worker — prices, push and sync

`worker/` is a Cloudflare Worker on the owner's free account. It exists
because three things a static site cannot do all needed the same thing, and
it turned out to be one small server rather than three workarounds.

**Live:** `https://menayot.talfarage3331.workers.dev`
**Deploy:** `cd worker && CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_API_TOKEN=proxy-injected npx wrangler deploy`

The token is injected by this environment's proxy, so the variable only needs
a placeholder — never a real value. Account id `0bc8a25e796ce9a0b3f639d154d4989b`.

| Endpoint | Does |
| --- | --- |
| `GET /v1/prices` | The current snapshot, with CORS. What the app reads. |
| `POST /v1/track` | Follow a symbol the catalogue does not list. |
| `POST /v1/register` | Stores a device's push subscription and its thresholds. |
| `POST /v1/unregister` | Drops one. |
| `POST /v1/test-push` | One notification now, so a user can prove it works. |
| `GET/PUT /v1/portfolio/:code` | Sync by random code. |
| `POST /v1/admin/run` | Runs a full cycle now and reports every decision. |
| `GET /v1/earnings` | The earnings calendar. 404 until a key is set. |
| `GET /v1/admin/log` | The last 20 sends, with timestamps and trigger. |
| `GET /health` | Snapshot age, device count, whether push is configured. |

Storage is the `STORE` KV namespace (`8d0d47fc95054308be64b56c60fa8698`):
`prices`, `sub:<hash>`, `state:<hash>`, `portfolio:<code>`.

Two secrets, both set with `wrangler secret put`:

- `VAPID_PRIVATE_KEY` — the signing key. Its public half is in
  `worker/src/index.ts` and `src/lib/push.ts` and **must match**; regenerate
  both together or nothing sends.
- `ADMIN_TOKEN` — guards `/v1/admin/run`. Without the header that route
  answers 404, so it does not advertise itself.
- `ALPHAVANTAGE_KEY` — optional. Without it the earnings calendar is not
  fetched and its endpoint answers 404.

**`POST /v1/admin/run` is the debugging tool to reach for first.** It runs a
cycle against live prices and returns, per threshold, the price, the band and
what it decided: `sent`, `already-breached`, `inside-band` or `no-price`.
Add `?dry=1` to see the decisions without sending or touching state. Markets
are shut most of the time, so without this the only way to check alert logic
is to wait for a price to move.

### What is tracked, and how it fits in the budget

`scripts/universe.json` is a **catalogue of 725 instruments** — US stocks and
ETFs, plus indices, commodities, currencies and crypto, each one checked
against the provider before it went in. A few perfectly valid tickers return
no price at all and were dropped; the file names them.

The catalogue is far bigger than a single run can fetch: **a Workers
invocation on the free plan may make 50 subrequests, and the provider takes
20 symbols per request.** So `refreshPrices` does not fetch all of it:

- Everything **anyone actually follows** — a push threshold, a synced
  portfolio, a symbol asked for through `/v1/track` — is fetched **every
  run**. Alerts are therefore never delayed by the size of the catalogue.
- The rest rotates **one slice of 360 at a time**, chosen by the clock
  (`Math.floor(Date.now()/120_000) % slices`) so no cursor has to be stored
  and consecutive cron ticks take consecutive slices. A full pass takes about
  six minutes.
- Each run **merges into** the stored snapshot rather than replacing it, so a
  symbol keeps its last price between its slices.

Do not "simplify" this back into fetching the whole list: at 725 symbols that
is 37 subrequests, and a cycle that also has to send notifications would run
out of budget and fail outright.

### Following something that is not in the catalogue

`POST /v1/track {symbol}` is the answer to "it does not recognise my stock",
and it means **nobody has to edit a file in the repository and wait for a
deploy**. The Worker checks the symbol against the provider before accepting
it, so a typo comes back `404 unknown` rather than being followed forever,
and a bad shape comes back `400 shape`.

Two things call it, both by themselves:

- `useTracking` asks about any holding missing from the feed, once per
  session. That is what makes a restored backup or a synced portfolio full of
  unusual symbols start working on its own — and it refreshes the Worker's
  record of interest, so a symbol still held never ages out.
- `HoldingForm` offers a "חפש ועקוב" button when a typed symbol is unknown.

Accepted symbols live under the `extra` key, capped at 120 and dropped after
21 days without a mention. They are fetched every run, like anything else
followed. A symbol already in the catalogue is answered from the snapshot, or
fetched on the spot if its slice has not come round yet — nobody should wait
on a rotation they cannot see.

### Why prices moved here

The quote provider sends no CORS headers, so the browser still cannot call it
— but the Worker reaches it in about 60ms, and Cloudflare honours its cron.
GitHub granted 3 scheduled runs out of roughly 120 requested over two days.
That pipeline is deleted; do not resurrect it, and do not run a second sender
anywhere, or every alert arrives twice.

Cron is `*/2 13-22 * * 1-5` — every two minutes while US markets are open.
**Cloudflare honours it**: with the schedule temporarily set to every minute,
three unattended refreshes were observed by polling `/health`, which never
triggers a refresh itself.

**KV reads lag its writes by up to a minute.** The scheduler alone therefore
does not bound what a user sees, which is why a request for prices refreshes
behind the answer past 1.5 minutes and waits for a fetch past 4. A fetch takes
about half a second, so the ceiling is cheap. Do not remove the blocking
branch and rely on the schedule.

### How long an alert actually takes — measured

`GET /v1/admin/log` exists so this can be answered with a number instead of a
guess: it is read-only, so polling it cannot cause the thing being measured.

A threshold set while already crossed became a sent push in **48 seconds**
with a one-minute cron, and in **7 seconds** with a two-minute cron that
happened to tick straight away. Both sends recorded `trigger: cron`, so the
scheduler did the work.

The honest bound: a crossing is caught **within one cron interval**, so at
most about two minutes, plus however old the price snapshot was — at most
four. Typically it is one to two minutes end to end.

### The earnings calendar

The Worker refreshes it once a day (`23 10 * * *`) and serves it at
`GET /v1/earnings`. Without `ALPHAVANTAGE_KEY` nothing is fetched, the
endpoint answers 404, and the earnings parts of the app do not appear — which
is the honest display and what they already did.

Finding a source that would answer at all took six attempts. **Five refuse
datacenter addresses**, from this container and from a Cloudflare address
alike, so do not go looking again:

| Source | Answer |
| --- | --- |
| Nasdaq calendar | 520 to Cloudflare, timeouts from here |
| SEC EDGAR | 403 "Request Rate Threshold Exceeded", on the first request |
| The quote provider's fundamentals | 401 without a session token |
| stooq | connection reset |
| ntfy, tried as a relay | 429 intermittently |
| **Alpha Vantage** | **200** |

**The free allowance is 25 requests a day**, and it is shared across every
function on the key. Diagnostic probing burns it fast, so probe sparingly: a
used-up allowance and a gated endpoint look almost identical from the outside.

The whole-market call (`EARNINGS_CALENDAR` with `horizon=3month` and no
`symbol`) answers `{}` — two bytes. Whether that is the free plan refusing
the endpoint or something else is **not settled**; the first time it was seen
the daily allowance was already spent, so the two causes could not be told
apart. `fetchEarnings` therefore no longer gives up there: it falls back to
per-symbol requests for the symbols people actually follow
(`watchedSymbols`), up to 15, spaced 1.3s apart.

Refusals are detected by shape, three ways, because none of them arrive as an
error status:

- JSON body with a 200 — the usual rate-limit or bad-key message.
- The literal `{}` — specific to the whole-market call.
- A CSV body whose second row spells a word one character per cell
  (`I,n,f,o,r,m,a,t,i,o,n`) — the refusal message run through the CSV
  formatter. A naive parse turns this into an empty calendar, silently.

Only a used-up allowance stops the run; any other refusal lets the remaining
symbols be tried.

The response is CSV and company names contain commas, so quoted fields are
respected. Rate limits and bad keys come back as **JSON with a 200**, not as
an error — a naive parse would turn that into an empty calendar, so
`fetchEarnings` rejects a body starting with `{`. The parser is tested
against a row with a quoted comma, a duplicate symbol, an untracked symbol
and a missing estimate.

`POST /v1/admin/run?earnings=1` refreshes on demand, which is how to check a
new key without waiting a day.

### Who sees what

Several people use this, so it matters which state is whose. **Nothing about
one person's holdings or thresholds is shared with another**, and that was
tested rather than assumed:

| State | Scope | Key |
| --- | --- | --- |
| The portfolio | that browser alone | `localStorage` |
| In-app breach state | that browser alone | `localStorage` |
| Push subscription and its thresholds | that device alone | `sub:<hash of endpoint>` |
| Which side of its band each threshold sits on | that device alone | `state:<hash of endpoint>` |
| A synced portfolio | whoever holds the code | `portfolio:<code>` |
| Prices, the catalogue, the earnings calendar | everyone | `prices`, `extra`, `earnings` |

Proved against a Worker with two registered devices:

- Two devices with **different bands on the same symbol** each got their own
  verdict in one cycle — one `sent`, one `inside-band` — and only the crossed
  one was delivered to.
- **Each notification is encrypted to that device's own subscription key.**
  The other device's key could not decrypt it; that was attempted, not
  assumed.
- Moving one device's band left the other's breach state alone, and
  unregistering one device left the other registered and alerting.
- Two sync codes returned only their own portfolio; an unused code is 404 and
  a malformed one 400.

What **is** shared, and should stay understood:

- **The price snapshot is public.** A symbol somebody asked for through
  `/v1/track` appears in it, so an unusual symbol reveals that *somebody*
  follows it — never who. No request carries an identity.
- **A sync code is the whole credential.** Whoever has it can read and write
  that portfolio. The interface treats it as a secret for that reason.
- A push endpoint is never returned by any route, but anyone who had one
  could unregister that device or send it a test. Do not add a route that
  lists or echoes endpoints.
- `/v1/admin/log` spans devices. It records a **short subscription id, not
  the device's own name for itself** — it exists to measure how long an alert
  takes, which needs one device told apart from another, not whose phone it
  is. Keep it that way.

### Sync

`SyncPanel` stores the portfolio under a random 12-character code and uploads
on every change, debounced. On a second device the same code pulls it. The
code is the only credential there is — whoever holds it can read and write
that portfolio — so the interface treats it as a secret, not a username. Last
write wins.

The alphabet omits I, O, 0 and 1, because the code gets read off one screen
and typed on another.

**`SyncPanel` and `BackupPanel` render whether or not anything is held.** They
used to sit inside the "has holdings" branch, which put them out of reach on a
fresh device — exactly when someone needs to enter a code or restore a file.
Do not move them back.

### Push, and what is actually irreducible

The push crypto is hand-written against Web Crypto, because the Node library
cannot run in a Worker. Hand-written crypto deserves suspicion, so it was
proved rather than read:

- A test played the browser — made a real subscription key pair, had the
  Worker encrypt for it, and **decrypted the result**. The plaintext came back
  byte for byte, Hebrew included, with the correct record delimiter.
- The VAPID token was verified against the public key, and then against
  Google: a send to a real FCM endpoint with a nonsense token returned **410**,
  not 401 or 403. Google accepted the signature and only rejected the token,
  which is exactly what an expired real device returns.

Turning push on is now **one tap**. The app subscribes and registers itself;
nobody pastes anything. Thresholds are re-sent whenever they change, debounced,
so an edited band takes effect by itself.

What remains irreducible: **granting permission happens on the device.** No
server changes that — preventing exactly that is what the permission model is
for. On iOS it also requires the app to be on the home screen first.

A `404` or `410` from the push service means the browser discarded that
subscription, and the Worker deletes it. That is self-cleaning, and was seen
working: dead test registrations disappeared on their own.

## How in-app alerts work, and their one real limit

`src/lib/alerts.ts` compares each holding's price against its `alertLow` and
`alertHigh`. An alert fires on the **transition** into a breach: the side is
remembered in localStorage and only clears when the price returns inside the
band, so one crossing notifies once rather than on every refresh.

These in-app alerts fire only while the app is running. They are now a
belt-and-braces layer: the Worker reaches a closed phone, and this catches a
crossing the moment someone opens the app.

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
worker/
  src/index.ts          Routes, crons, storage
  src/prices.ts         Fetches quotes
  src/earnings.ts       Fetches and parses the earnings calendar
  src/push.ts           VAPID signing and aes128gcm encryption, Web Crypto only
scripts/
  universe.json         Symbols the Worker tracks (it imports this file)
src/
  types.ts              Shared data shapes
  lib/
    money.ts            Formatting and input parsing
    portfolio.ts        Value, profit/loss, day change, allocation  (pure)
    alerts.ts           Threshold crossing detection                (pure)
    quotes.ts           Fetching the price feed, resolving a holding's price
    earnings.ts         Reading the Worker's calendar; date and figure text
    search.ts           Finding a symbol by ticker or company name    (pure)
    track.ts            Asking the Worker to follow a new symbol
    storage.ts          localStorage, validation, v1→v2 migration
    notify.ts           Notification permission and display
    backup.ts           Export and restore the portfolio as a JSON file
    persistence.ts      Persistent-storage request and backup staleness
    push.ts             Subscribe, register with the Worker, test, unsubscribe
  hooks/
    usePortfolio.ts     Owns holdings and every action on them
    useQuotes.ts        Keeps the price feed current (timer + on refocus)
    useEarnings.ts      Loads the earnings calendar (on mount + on refocus)
    useAlerts.ts        Runs detection and raises notifications
    useTracking.ts      Asks the Worker about holdings the feed is missing
  components/           One component per file, presentational
  App.tsx               Composition and the edit sheet's open state
  main.tsx              Mounts App inside ErrorBoundary
  sw.ts                 Service worker: precache plus the push handlers
```

`lib/` is pure and trivially testable, `hooks/` own state and side effects,
`components/` only render. Keep new code in the layer where it belongs rather
than widening `App.tsx`.

## Less text, more picture

The owner asked for this in so many words, and it is the standing rule for
new work: **say it with a drawing or a number, not a paragraph.** Concretely:

- Every holding row carries an **alert band** — a track with the price
  marked between the two bounds. Three numbers and the arithmetic between
  them become one glance. `bandGeometry` in `lib/alerts.ts` computes the
  positions; the track's ends are the outermost of the bounds and the price,
  padded, so a price that has run past a threshold still paints inside the
  track with the crossing visible. A one-sided band works the same way: with
  only a floor, the safe region runs to the right-hand edge.
- **Tapping that band opens `AlertSheet`** — the two bounds and nothing else.
  Changing a threshold used to take four taps through the detail view and the
  full edit form, past quantity and purchase price that were not changing.
  This is the thing people open the app to do; keep it one tap.
- **Sync, backup and the guide live in `Panel`**, closed by default, one line
  each when shut. They are explanation that matters once and then sits on the
  main screen forever, pushing the holdings off the bottom. The backup panel
  opens itself only when it has a real warning.
- Copy is one sentence per idea. If a second sentence is only restating the
  first in more words, cut it.

When adding to a screen, ask what it pushes down. The holdings are the
reason anyone opened the app.

## Entering a holding

Nobody remembers that Nvidia trades as NVDA, so the symbol field searches.
`searchSymbols` matches the query against both the ticker and the company
name carried by the price feed, ranked exact-ticker, ticker-prefix,
name-prefix, then contains. `SymbolPicker` renders the matches in the form's
flow rather than in a floating dropdown — the sheet already scrolls, and a
dropdown over a scrolling sheet on a phone fights the scroll.

**While suggestions are showing, the form says nothing about the symbol being
untracked and hides the manual-price field.** Mid-search that warning is not
news, it is noise: `nvid` is not a ticker yet because the user has not
finished choosing. Both react to `searching`, not to `!quote`.

The alert bounds carry percentage buttons, which fill the field from the
current price. "Ten percent below" is how a stop is actually thought about,
and doing that arithmetic on a phone keypad is where someone gives up and
leaves the field empty. They render only when there is a price to measure
against — live, or typed in by hand.

`Guide` holds the five steps of working the app, in Hebrew, inside the app.
It opens by itself when the portfolio is empty, folds once there is one, and
the `?` in the header reopens it and scrolls it into view. Keep it in step
with what the app actually does; it is the only instructions anyone has.

## Colour

The app is light. Every colour goes through a semantic token in the `@theme`
block, so no component picks a shade: `paper` is the page, `card` is anything
raised off it, `line` and `line-strong` are borders and quiet buttons, and
text runs `head`, `sub`, `body`, `muted` from darkest to lightest. Do not
reach for Tailwind's own `slate-*` or a raw hex in a component — a one-off
shade is how a palette comes apart.

**`up` and `down` are used both as text on the page and as a button carrying
white text**, and those two are the same contrast calculation, so each is
dark enough to clear 4.5:1 either way. The first light palette failed this:
the green read 4.12:1 and every price in it was legally too faint. Check a
new shade before using it rather than after.

### Testing contrast

There is a contrast audit in the scratchpad that walks every visible text
node, finds its first opaque ancestor background, and compares. It caught 49
real failures on the first light build.

**Read colours back through a canvas, not by parsing the computed string.**
Tailwind v4 serialises its built-in palette as `oklch()`, whose three numbers
are nothing like r,g,b — a regex that scrapes numbers out of the string and
treats them as RGB scores every such element wrong, in both directions. Paint
the colour into a 1x1 canvas and read the pixel: that gives true sRGB
whatever the notation. The audit got this wrong first and reported a passing
amber panel as a 1.12:1 failure.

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
- **A number line runs left to right, against the page.** The alert band and
  the range bars put the low on the left and the high on the right, inside a
  `dir="ltr"` wrapper. Following the page's RTL flow would mirror them, and
  anyone used to a chart would read the band backwards.
- **Placeholders need direction too.** A `placeholder` of unknown direction
  renders by the element's direction, not its own, so `Apple Inc.` in an
  RTL-inheriting input paints as `.Apple Inc` — the same bug as the value,
  and invisible to a test that only measures rendered values. The company
  name input carries `dir="auto"` for exactly this.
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

Mock the price feed at the **Worker** URL, not the old GitHub one — tests that
still mock the retired feed quietly run against live prices and start failing
on whatever the market did that day.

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

0. **The earnings calendar is wired and keyed but has not yet produced a
   calendar.** The key is set; the code, parsing, storage, schedule and UI are
   in place and tested. What is unknown is whether this key's plan serves
   `EARNINGS_CALENDAR` at all, because the daily 25-request allowance was
   spent on diagnostics the same day it was set. The daily cron retries by
   itself with a fresh allowance; check `GET /v1/earnings` and the `note` from
   `POST /v1/admin/run?earnings=1` — and **do not spend more than a request or
   two probing**, or the answer is unobtainable for another day. Until it
   answers, the earnings parts of the app stay hidden, which is the honest
   display.
1. **Nothing else blocking.** Prices, alerts, push and sync are live and
   verified end to end against the Worker and real prices.

2. **Price history and a chart** of portfolio value over time. Would need the
   price Action to append to a history file rather than replace it.
3. **Dividends and fees** in the profit calculation.
4. **Earnings beyond 45 days**, and past results rather than only the next one.
