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
**Typecheck first:** `cd worker && npm run check`. Wrangler bundles with esbuild and
**does not typecheck** — a rewrite once deleted two helper functions and
deployed cleanly; every cycle would have thrown a ReferenceError and frozen
all prices. `npm run check` generates the Workers types and runs `tsc`; it is
the only thing that catches that. The generated `worker-configuration.d.ts`
is 650 KB and gitignored.

The token is injected by this environment's proxy, so the variable only needs
a placeholder — never a real value. Account id `0bc8a25e796ce9a0b3f639d154d4989b`.

| Endpoint | Does |
| --- | --- |
| `GET /v1/prices` | The current snapshot, with CORS. What the app reads. |
| `POST /v1/track` | Follow one symbol, checked against the provider first. |
| `POST /v1/follow` | The app reports everything it holds, once a session. |
| `GET /v1/search?q=` | Any instrument by name, from the provider's directory. No KV. |
| `GET /v1/live?symbols=` | Current quotes for one device's holdings. No KV. |
| `POST /v1/register` | Stores a device's push subscription and its thresholds. |
| `POST /v1/unregister` | Drops one. |
| `POST /v1/test-push` | One notification now, so a user can prove it works. |
| `GET/PUT /v1/portfolio/:code` | Sync by random code. |
| `POST /v1/admin/run` | Runs a full cycle now and reports every decision. |
| `GET /v1/earnings` | The earnings calendar. 404 until a key is set. |
| `GET /v1/admin/log` | The last 20 sends, with timestamps and trigger. |
| `GET /health` | Snapshot age, followed count, whether push is configured. Add `?devices=1` for the device count — it costs a list. |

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

### The free-plan quotas, measured

Two Cloudflare free-plan limits bind this Worker, and both were **read from
Cloudflare's own analytics**, not estimated. Query them with the GraphQL API
(`kvOperationsAdaptiveGroups`, `workersInvocationsAdaptive`) through the
proxy-injected token; do that before and after any change to the cycle.

| Per day | Limit | Before (Dec 2) | Designed for now |
| --- | --- | --- | --- |
| KV `list` | 1,000 | **903** | **~480** — one per run, 480 runs |
| KV `write` | 1,000 | 595 | **~480** — one per run, 480 runs |
| Subrequests per invocation | 50 | ~19 | ≤ 20 + pushes |

"Measured" means Cloudflare's per-minute counts for the twenty minutes after
the change: 10 lists and 10 writes for 10 cron runs, against 180 lists and
130 writes in two hours before it. Three consecutive runs then fetched
395/395, 396/396 and 395/395 symbols with no failed batch.

903 of 1,000 lists was one busy day from a cycle that throws on `list()`
and freezes every price and alert. Where it came from, and what replaced it:

- **Three lists per run** (registrations twice, synced portfolios once).
  Now one: `runCycle` lists registrations and hands their symbols to
  `refreshPrices`, which lists nothing.
- **Two writes per run** (the snapshot, and every device's breach state
  whether or not it changed). Now the state is written **only when it
  changed** — on almost every run it has not.
- **Requests refreshing on every poll.** An app left open at night or on a
  weekend triggered a full cycle every ~90 seconds. Now `/v1/prices` refreshes
  behind the answer past 3 minutes in session and 15 minutes outside it, waits
  for a fetch only past 6 minutes in session (the cron is plainly down), and
  one isolate starts a request-triggered cycle at most every 90 seconds.
- **The app polled every 60 seconds** against a server that changes every
  120. It polls every 120 now, and still refreshes the moment it is opened.
- `/health` listed devices on every call; that is opt-in now.

Session means the cron's own window: weekdays, 07:00–22:59 UTC (`inSession`),
which is 480 runs a day. It was 13:00–22:59 until Tel Aviv was added — see
below — and the per-run cost was measured at that size: one list, one write.

### What is tracked

`scripts/universe.json` is a **catalogue of 767 instruments** — US stocks and
ETFs, indices, commodities, currencies, crypto, and 44 Tel Aviv listings —
each checked against the provider before it went in. A few perfectly valid
tickers return no price at all and were dropped; the file names them.

The catalogue is bigger than one run can fetch (20 symbols per provider
request, a subrequest budget per invocation), so `refreshPrices` fetches at
most **20 batches** a run:

- **Followed symbols every run**, up to 10 batches: push thresholds, the
  exchange rates `ILS=X`, `EURUSD=X`, `GBPUSD=X`, and everything any app has
  reported holding (the `followed` map).
- **The rest rotates** in the remaining batches, one slice per run, chosen by
  the clock (`Math.floor(Date.now()/120_000) % slices`) so no cursor is
  stored. A full pass takes two or three runs — four to six minutes —
  depending on how many batches the followed symbols take.
- Each run **merges into** the stored snapshot, so a symbol keeps its last
  price between its slices.
- Batches go out **five at a time**, not all at once — a burst of eighteen is
  what a provider answers with 429. The cycle report's `fetch` field gives
  `wanted`, `got`, `failedBatches` and their HTTP statuses, so a refusal shows
  up as a number.

### Following what people hold

The `followed` map (KV key `followed`; it was once called `extra` and is
migrated on first write) holds every symbol someone holds or asked for, with
when it was last mentioned. Three things feed it:

- `useTracking` reports **all held symbols in one `POST /v1/follow`** once a
  session. That makes "fetched every run" true for everyone, not only people
  who turned on push or sync; and anything missing from the snapshot — a
  fund outside the catalogue, a restored backup full of odd symbols — comes
  back priced in the same answer.
- `HoldingForm`'s "חפש ועקוב" button calls `POST /v1/track` for one symbol.
- Push thresholds are fetched every run regardless, from the registrations.

A symbol the provider does not know comes back `unknown` and is **not**
followed. A mention younger than 12 hours costs no write, so an app opened
forty times a day writes at most once. Unmentioned for 21 days, a symbol
drops out; the map is capped at 200.

### Anywhere in the world

Any listing the provider prices works end to end — search, tracking, alerts,
totals: `7203.T` (Toyota, Tokyo, ¥), `SAP.DE` (€), `AZN.L` (£), `0700.HK`,
`RELIANCE.NS`, `M&M.NS` (`&` is allowed in `SYMBOL_SHAPE` for this), indices
like `^N225` and `^GDAXI`, and the catalogue now carries 25 world indices and
23 exchange rates.

**Totals in any currency.** The provider quotes `XXX=X` as units of that
currency per dollar (`JPY=X` 160, `ILS=X` 3.29), so `usdPerUnit` inverts it
for every currency alike. The app asks for exactly the rates its holdings
need (`ratesFor`), sending them with `/v1/follow` and `/v1/live`, so a rate is
fetched only while someone owns something priced in it. Checked: AAPL $2,000
+ Toyota ¥350,000 at 160 + SAP €950 at 0.92 summed to $5,220.11, nothing left
out; 53 ¥, € and £ amounts painted correctly in RTL.

Search results show **the exchange** next to the type ("Tokyo", "NYSE",
"OTC Markets", "Frankfurt"), because Toyota has five listings and the person
choosing needs to know which is which. The Worker translates well-known
global names typed in Hebrew (טויוטה, סמסונג, נסטלה, שופיפיי…) and drops any
Hebrew it does not know before asking the provider, which answers Hebrew with
HTTP 400. The app's `names.ts` adds Hebrew search names for the major world
indices (ניקיי, דאקס, פוטסי, האנג סנג…).

Alerts were checked on the live Worker with a test device: a floor crossed
on 7203.T and a ceiling crossed on BTC-USD were both due to send; bands
around ^N225 and SAP.DE stayed inside. The message reads in the
instrument's currency, "¥3,658".

How current a foreign price is depends on the exchange: the free feed delays
some markets by 15–20 minutes, as with Tel Aviv. The "נכון ל־" note on each
row says so whenever it applies.

### Tel Aviv, and currencies

The provider quotes Tel Aviv in **agorot** (`ILA`) — a Teva share comes back
as 13,290, not ₪132.90. `prices.ts` brings every minor unit to its main one
at the source (`ILA`→`ILS`, `GBp`→`GBP`, `ZAc`→`ZAR`), so nothing downstream
has to know. This was checked against the New York listing times the
exchange rate: TEVA.TA ₪132.90 against TEVA $39.75 × 3.29.

In the app, **every holding is priced in its own currency** — `currencyOf`
reads it from the quote, dollars when there is none. `formatMoney(amount,
currency)` shows `₪7,424.00` for a Tel Aviv row and its form labels say
`(₪)`. Buy price and alert bounds are entered in that currency, and the
Worker compares them against a price in the same currency, so nothing is
converted on the way to an alert.

**The portfolio totals are in dollars.** `usdPerUnit` converts each holding
at today's rate from the always-fetched exchange rates. A holding whose
currency has no rate is **left out and counted**, and the summary says so —
adding shekels to dollars as if they were the same is worse than a total
that admits it is missing something.

**Tel Aviv prices from this provider run about 15–20 minutes behind.**
Measured on a Friday morning with the cron firing every two minutes: at
08:48 UTC every Tel Aviv quote carried a last-trade time of 08:31, and they
advance together in five-minute steps. US quotes are near real time. This is
the free feed, not the Worker — fetching more often would not help. An
alert on a Tel Aviv share therefore fires about a quarter of an hour after
the crossing, plus up to two minutes for the cron.

**Alerts on Tel Aviv shares were proved end to end**: a floor of ₪80 on
LUMI.TA at ₪74.24 was sent once, decrypted, and read "לאומי ירדה אל מתחת
ל־₪80.00. המחיר כעת ₪74.24."; the next run stayed silent; a ceiling of ₪130
on TEVA.TA at ₪132.90 fired with "עלתה אל מעל". The app sends each
holding's name with its thresholds, and `labelFor` uses it in the
notification **only when it is Hebrew** — a Latin name like "Apple Inc."
next to a Hebrew verb is laid out by the phone, not by this app, so US
stocks keep their ticker.

`lib/names.ts` holds Hebrew names: Tel Aviv listings are **shown** by them
("לאומי", not "BK LEUMI LE ISRAEL"), and a handful of US names are there
for **search only** ("אפל" finds AAPL, which still reads "Apple Inc."). A
Tel Aviv ticker also matches without its suffix: "LUMI" finds LUMI.TA.

### Finding anything: search, and the Tel Aviv fund directory

The catalogue is a few hundred symbols; the provider knows tens of
thousands. Search runs in three layers, cheapest first (`useSymbolSearch`):

1. **What the feed prices** — instant, with prices.
2. **`src/data/il-funds.json`: all 490 Tel Aviv ETFs** (KSM, Tachlit, Harel,
   MTF, Psagot/IBI, More), loaded as its own 24 KB chunk the first time
   anyone searches. Built by sweeping each house's ticker pattern
   (`KSM-F1.TA` … `KSM-F400.TA` and so on) through
   `POST /v1/admin/run?resolve=…`, which prices a list without storing it.
   The provider's name search returns only about seven hits per query, so a
   house with 177 funds cannot be enumerated by name — the ticker sweep is
   what makes the list complete. The highest number found per house is far
   below the end of its range (KSM 248, Harel 303 of 400), so nothing was cut
   off. **A batch where none of the 20 symbols exist answers 404**, which the
   fetch stats count as a failed batch; that is absence, not throttling.
3. **`GET /v1/search`** — the provider's own symbol directory, asked when
   the first two find fewer than five. Any exchange, fund, index or coin.

Hebrew works in all three: `translateQuery` (app) and the Worker's
`toEnglish` turn "קסם", "תכלית", "הראל", "מגדל", "פסגות", "מור", "אס אנד פי",
"נאסדק", "ת״א", "זהב", "בנקים", "אג״ח" into the words names are written in,
**as whole words only** — "מור" must not eat the start of "מורגן". Unknown
Hebrew stays Hebrew and matches `names.ts`. The provider rejects Hebrew
outright (HTTP 400), so untranslated Hebrew must never reach it.

Every word of a query must appear. Ties go to Tel Aviv and US listings, then
**the shorter name** — "קסם נאסדק" means KSM ETF (4D) NASDAQ 100, not the x3
leveraged fund whose name says the same and more — and only then to whatever
already has a price, because that is incidental (a fund someone once
followed).

Picking an unpriced result fetches its price at once through `/v1/track`;
nobody has to find a button. Fund names come from the provider's **long**
name with the manager's legal name cut off at the first ` - ` that has a
space before it ("Ltd. -KSM" is written both ways; "TA-35" is not cut).
Every KSM fund's short name is "KSM MUTUAL FUNDS", which is why the long name
is used everywhere now.

### Live prices for what someone is watching

The snapshot moves every two minutes and KV can lag a minute more. That is
right for alerts and browsing, not for someone watching their own positions.
`useLiveQuotes` asks `GET /v1/live` for this device's holdings **every 30
seconds while the app is visible**, and the app lays those quotes over the
snapshot — the list, the totals, the in-app alerts and the header's
"updated" all read the merged set. The route reads and writes no KV, so the
quota that binds this Worker is untouched, and a 15-second memo per symbol
means ten phones on one stock cost the provider one request.

**The provider serves stale copies, and prices must never step back.**
Measuring `/v1/live` after the US open showed one answer in three with
prices 30 to **174 seconds** old — the exact earlier prices, served again.
`cache: 'no-store'` did not help: the cache is the provider's own edge, not
Cloudflare's. Two fixes, both needed:

- `fetchBatch` adds a **unique query parameter** to every request, so no
  edge can answer from a cache. Re-measured over three minutes: worst age
  **15 seconds**, which is the live memo by design.
- **Quotes are merged by trade time, never by arrival** — `newer()` in the
  Worker (snapshot merge, live memo, `follow`) and `mergeByTradeTime` in the
  app (live over snapshot). Requests alternate between isolates with their
  own 15-second memos, so consecutive answers can still differ by up to 15
  seconds; the merge is what keeps a price from walking backwards on screen
  or in the alert cycle.

A price stepping back is not cosmetic. Near a narrow band it reads as cross,
uncross, cross again — and the owner's NVDA band, 40 cents wide, logged seven
alerts in 50 minutes on Dec 3, with the price alternating between two
values the way stale and fresh answers would.

**Every Playwright test must mock `**/v1/live**`** as well as `/v1/prices`.
Without it the live route pulls real prices over the mocked snapshot, and
tests fail on whatever the market did that day — which is exactly how a
whole suite went red the day this landed.

What live does not change: **Tel Aviv stays 15–20 minutes behind**, because
that is the free feed. So a price that is not current says so: rows and the
detail sheet show "נכון ל־16:13" whenever the trade behind a price is more
than five minutes old (`formatPriceAge`) — a Tel Aviv quote in session, or
any price after the close, with its date if it is from another day.

### Why prices moved here

The quote provider sends no CORS headers, so the browser still cannot call it
— but the Worker reaches it in about 60ms, and Cloudflare honours its cron.
GitHub granted 3 scheduled runs out of roughly 120 requested over two days.
That pipeline is deleted; do not resurrect it, and do not run a second sender
anywhere, or every alert arrives twice.

Cron is `*/2 * * * *` — **one schedule that wakes every two minutes around
the clock**, with `shouldRun` deciding which wake-ups do work:

| When (UTC) | Cadence | Covers | Runs |
| --- | --- | --- | --- |
| Weekdays 07:00–22:59 | every 2 min | Europe, Tel Aviv, the US | 480 |
| Every day 23:00–06:59 | every 4 min | Sydney, Tokyo, Seoul, Hong Kong, Shanghai, Mumbai, crypto | 120 |
| Weekend days 07:00–22:59 | every 10 min | crypto | 96 |

That is at most **600 runs a weekday, 216 a weekend day**, at one list and one
write each. Monday's Asia opens Sunday 23:00 UTC, inside the overnight shift.
Simulated over a week: every hour of every day covered.

**Observed live the first night** (Dec 7–8, from Cloudflare's per-minute
counts): a working run every 4 minutes from 23:00 UTC, one list and one write
each, 0 errors, and the in-between wake-ups returning with no KV cost at all.
The Nikkei, KOSPI and ASX moved from Tokyo's open; Hong Kong and Shanghai
from theirs at 01:30. Asian quotes run about 18–20 minutes behind on the
free feed, like Tel Aviv.

**Why one schedule:** the free plan allows **five cron triggers per account**,
and another Worker on this account (`polio-drift-worker` — not ours; do not
touch it) holds two. A deploy asking for four of our own failed with error
10072. A wake-up that returns early costs no KV, so gating in code is as cheap
as separate schedules. The earnings cron is the other one we hold.

Outside New York hours the rotation covers everything that is **not a plain
US ticker** (`tradesBeforeNewYork`: no suffix, no `^`, no `=`): Tel Aviv,
Tokyo, London, indices, currencies, crypto — about 114 catalogue symbols,
six batches. Anything someone holds is fetched every run regardless.

**Write days of the week as names, never numbers.** Cloudflare counts them
from **1 = Sunday**, so the original `1-5` meant Sunday to Thursday. For the
Worker's whole first week the cron ran on Sundays, with every market shut,
and never on a Friday — a Friday crossing reached a phone only if someone
happened to open the app. Nobody noticed because the code looked right; it
was caught by a scheduled morning check that read Cloudflare's per-hour
invocation counts (`workersInvocationsAdaptive` by `datetimeHour`) and found
a full cron pattern on Sunday Nov 29 and nothing on Friday Dec 4. `inSession`
in the code uses JavaScript's `getUTCDay`, where 1 *is* Monday, so it was
right all along; only the cron string was wrong. After the fix the snapshot advanced unattended
at 08:40:56, 08:42:56, 08:44:56 and 08:46:56 UTC on that Friday, observed
through `/health` only — the new schedule took about ten minutes to apply. **Tel Aviv has traded Monday to Friday since January
2026**, roughly 09:59–17:15 Israel time (Friday to about 14:00), which is
06:59 or 07:59 UTC depending on Israeli summer time. When the window was
still 13:00 UTC, the first five hours of every Tel Aviv session had no cron
at all, so an alert on an Israeli stock could not fire before 15:00 Israel
time. Before New York opens (`usOpen`), the rotation only covers what is
trading then — `.TA`, currencies, futures, crypto — since refetching closed
US prices spends provider requests for nothing.
**Cloudflare honours it**: with the schedule temporarily set to every minute,
three unattended refreshes were observed by polling `/health`, which never
triggers a refresh itself.

**KV reads lag its writes by up to a minute.** The scheduler alone therefore
does not bound what a user sees, which is why a request for prices in session
refreshes behind the answer past 3 minutes and waits for a fetch past 6. Do
not remove the blocking branch and rely on the schedule — and do not tighten
these thresholds without reading the quota table above: each request-
triggered refresh is a list and a write.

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
| Prices, the catalogue, the earnings calendar, which symbols are followed | everyone | `prices`, `followed`, `earnings` |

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

- **The price snapshot is public.** A symbol reported through `/v1/follow`
  or `/v1/track` appears in it, so an unusual symbol reveals that *somebody*
  follows it — never who. The `followed` map holds symbols and dates only;
  no request carries an identity.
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

### An installed app updates itself

Browsers look for a new service worker when a page is **navigated to**. A
home-screen app on a phone is mostly **resumed**, not navigated to —
sometimes for days — so it never looked, and the only way to get a fix was
to delete the app and add it again.

`lib/update.ts` registers the worker itself (`injectRegister: false` in
`vite.config.ts`) and calls `registration.update()` on start, **every time
the app comes back to the foreground**, and every 30 minutes. `sw.ts`
already calls `skipWaiting` and `clientsClaim`, so a new worker takes over at
once; on `controllerchange` the page reloads into the new code — immediately,
unless an input has focus, in which case it waits until the field is left or
the app is backgrounded. localStorage survives the reload, so nothing is lost.

Proved with a real service worker in Playwright: version A open with a
holding, version B built underneath, a visibility change — the page reloaded
into B by itself, kept the holding, waited while a half-typed symbol had
focus, and did not reload when nothing had changed.

That test found a real bug first: the code read "was there a controller?"
once at startup. On a first visit there is none, so every later update in
that session was ignored. It is tracked as it changes now.

Two things to know when testing this:

- **`vite preview` cannot test updates.** It indexes `dist/` once at startup
  and never sees a rebuild. Serve `dist/` with `python3 -m http.server`
  through a `menayot` symlink instead.
- **Pages from before `update.ts` are rescued by the worker.** A page built
  before it has no `controllerchange` handler, so it kept running old code
  until the app was closed and opened a *second* time. That was measured,
  not guessed: the exact November build (`index-OVityyq5.js`, rebuilt from
  `fd94d49`) installed with a real service worker showed OLD on the first
  reopen and NEW only on the second — and the owner, told one reopen would
  do, reported "still not working" with his phone on a week-old version
  that could not find a single Tel Aviv share. The server data agreed: his
  registration was last written Nov 30, and no app had called `/v1/follow`
  since the new version shipped.

  `sw.ts` now asks every open page on activation whether it updates itself
  (`MessageChannel`, 1.5s). New pages answer `self-updating` from
  `update.ts` and keep their typing-aware reload; a page that stays silent
  is running old code and is `navigate()`d to its own URL. Re-measured: the
  November page switched to the new version **4.3 seconds** into the first
  reopen, holdings intact, with no further reloads.

  **Never await that navigation inside the `activate` event's `waitUntil`.**
  The navigation is a fetch the worker must answer, and a worker answers no
  fetch until activation has finished: a deadlock. The first version did
  exactly that, and Chromium broke it only by killing the event after five
  minutes — the page sat on the old version for 311 seconds. It is started
  with `setTimeout` after activation now.

  `public/registerSW.js` is back as a shim, because old pages' `index.html`
  still asks for it; it gives them one more `register()` and so one more
  update check. Browsers without `WindowClient.navigate` fall back to the
  second reopen.

- **The guide shows the build date** ("גרסה 2026-12-07"), injected as
  `__BUILD_DATE__` by `vite.config.ts`. When someone says it does not work,
  ask what that line says before anything else.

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
    currency.ts         A holding's currency and its dollar rate      (pure)
    names.ts            Hebrew names: shown for Tel Aviv, searched for all
    update.ts           Registers the service worker and keeps it current
    track.ts            Reporting held symbols, and following a new one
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
    useTracking.ts      Reports held symbols to the Worker once a session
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
