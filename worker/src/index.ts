import { fetchQuotes, newer, type FetchStats, type PriceSnapshot, type Quote } from './prices'
import { sendPush, type PushSubscription } from './push'
import { fetchEarnings, type EarningsFeed } from './earnings'
import { searchInstruments } from './search'
import universe from '../../scripts/universe.json'

/**
 * The menayot Worker.
 *
 * Three jobs, none of which a static site can do:
 *
 *  - **Prices.** Fetches quotes every couple of minutes while US markets are
 *    open and serves them with CORS headers the browser will accept.
 *  - **Push.** Holds each device's subscription, so nobody has to paste
 *    anything, and sends real notifications when a threshold is crossed.
 *  - **Sync.** Stores a portfolio under a random code, so the same portfolio
 *    opens on a second device. No email, no password, no account.
 */

type Env = {
  STORE: KVNamespace
  VAPID_PRIVATE_KEY?: string
  /** Guards the admin endpoint. Without it, that endpoint does not exist. */
  ADMIN_TOKEN?: string
  /** Without it the earnings calendar is simply not fetched. */
  ALPHAVANTAGE_KEY?: string
}

/** Matches the public key the app subscribes with. Public by design. */
const VAPID_PUBLIC_KEY =
  'BE2bJCaIjhFqDmlQor-AyRV1dekOXAXpdjd1z4ldrO9dOiURdx-bF4FPY5KkTbZ-VFGIVK3JRjfwShvmLjEP74U'

const VAPID_SUBJECT = 'https://github.com/talfarage3331/menayot'
const APP_URL = 'https://talfarage3331.github.io/menayot/'

const KEY_PRICES = 'prices'
const SUB_PREFIX = 'sub:'
const STATE_PREFIX = 'state:'
const PORTFOLIO_PREFIX = 'portfolio:'
const KEY_LOG = 'sendlog'
const KEY_EARNINGS = 'earnings'
/** Symbols someone holds or asked for, each with when it was last mentioned. */
const KEY_FOLLOWED = 'followed'
/** The previous name of the same map; read once and folded in. */
const KEY_EXTRA = 'extra'

/*
 * Two budgets bind this Worker, and both were measured, not guessed.
 *
 * Subrequests: a free-plan invocation may make 50, and the quote provider
 * takes 20 symbols per request. The catalogue is far larger than that, so a
 * run fetches everything anyone follows plus one rotating slice of the rest.
 *
 * KV operations: the free plan allows 1,000 lists and 1,000 writes a day.
 * The first version of this file listed three times and wrote twice per run,
 * and Cloudflare's own analytics showed 903 lists on a trading day — one busy
 * day from a cycle that throws and freezes every price. A run now lists once,
 * writes the snapshot once, and writes breach state only when it changed.
 */
const BATCHES_PER_RUN = 20
/** At most this many batches go to followed symbols; the rest rotate. */
const MAX_FOLLOWED_BATCHES = 10
const MAX_FOLLOWED = MAX_FOLLOWED_BATCHES * 20
/** A symbol nobody has mentioned in this long stops being fetched every run. */
const FOLLOWED_TTL_DAYS = 21
/** A mention younger than this is not worth a KV write to refresh. */
const FOLLOWED_REFRESH_HOURS = 12
/** Exchange rates the app needs to add an ILS holding to a USD total. */
const ALWAYS = ['ILS=X', 'EURUSD=X', 'GBPUSD=X']
/** What a symbol may look like: AAPL, BRK-B, ^GSPC, BTC-USD, GC=F, TA35.TA, 7203.T, M&M.NS */
const SYMBOL_SHAPE = /^\^?[A-Z0-9][A-Z0-9.=&-]{0,14}$/

/** How many recent sends to keep, so the scheduler's work is observable. */
const LOG_SIZE = 20

/** A sync code is kept to this shape so a typo cannot address someone else. */
const SYNC_CODE = /^[A-Z0-9]{8,32}$/

/**
 * Freshness bounds for a request that asks for prices.
 *
 * Reads from KV can lag its writes by up to a minute, so the scheduler alone
 * does not bound what a user actually sees. Past the first threshold the
 * answer is served and a refresh runs behind it; past the second the request
 * waits for a fetch, which takes about half a second. Together they put a
 * hard ceiling on staleness instead of hoping the schedule was on time.
 */
const IN_SESSION_BEHIND_MINUTES = 3
const IN_SESSION_BLOCKING_MINUTES = 6
/** Outside trading hours prices barely move, and every refresh costs quota. */
const OFF_SESSION_BEHIND_MINUTES = 15

type Alert = { symbol: string; name?: string; low: number | null; high: number | null }
type Registration = {
  device: string
  subscription: PushSubscription
  alerts: Alert[]
  updatedAt: string
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }))

    const url = new URL(request.url)
    try {
      return cors(await route(request, env, url, ctx))
    } catch (error) {
      return cors(Response.json({ error: String(error) }, { status: 500 }))
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Earnings move by days, prices by seconds, so they run on their own
    // schedules rather than dragging a daily fetch into every other minute.
    if (event.cron === EARNINGS_CRON) {
      ctx.waitUntil(refreshEarnings(env))
      return
    }
    if (!shouldRun(new Date(event.scheduledTime))) return
    ctx.waitUntil(runCycle(env, false, 'cron'))
  },
} satisfies ExportedHandler<Env>

async function route(
  request: Request,
  env: Env,
  url: URL,
  ctx: ExecutionContext,
): Promise<Response> {
  const path = url.pathname

  if (path === '/health') {
    const snapshot = await readPrices(env)
    return Response.json({
      ok: true,
      prices: snapshot ? { count: snapshot.count, updatedAt: snapshot.updatedAt } : null,
      // A list costs one of a thousand a day, so the device count is only
      // worked out when asked for.
      devices:
        url.searchParams.get('devices') === '1'
          ? (await env.STORE.list({ prefix: SUB_PREFIX })).keys.length
          : undefined,
      pushConfigured: Boolean(env.VAPID_PRIVATE_KEY),
      earningsConfigured: Boolean(env.ALPHAVANTAGE_KEY),
      catalogue: universe.symbols.length,
      followed: Object.keys(await readFollowed(env)).length,
    })
  }

  if (path === '/v1/prices' && request.method === 'GET') {
    let snapshot = await readPrices(env)

    // Self-healing, but priced. In trading hours the cron writes every two
    // minutes, so a snapshot older than three means it missed a tick and
    // the request refreshes behind the answer; older than six and the cron
    // is plainly down, so the request waits for fresh prices. Outside
    // trading hours nothing moves much and every refresh spends quota, so a
    // request refreshes at most every fifteen minutes and never waits.
    const age = snapshot ? ageMinutes(snapshot.updatedAt) : Infinity
    const session = inSession(new Date())

    if (!snapshot || (session && age > IN_SESSION_BLOCKING_MINUTES)) {
      if (await claimRequestCycle()) {
        const outcome = await runCycle(env, false, 'request')
        if (outcome.snapshot) snapshot = outcome.snapshot
      }
      if (!snapshot) return Response.json({ error: 'no prices yet' }, { status: 503 })
    } else if (age > (session ? IN_SESSION_BEHIND_MINUTES : OFF_SESSION_BEHIND_MINUTES)) {
      if (await claimRequestCycle()) ctx.waitUntil(runCycle(env, false, 'request'))
    }

    return Response.json(snapshot, {
      // Short enough to stay fresh, long enough to absorb a crowd.
      headers: { 'cache-control': 'public, max-age=30' },
    })
  }

  if (path === '/v1/earnings' && request.method === 'GET') {
    const stored = await env.STORE.get(KEY_EARNINGS)
    // 404 rather than an empty calendar: the app treats a failure as "no
    // calendar yet" and hides the section, which is the honest display when
    // nothing has been fetched.
    if (!stored) return Response.json({ error: 'no earnings yet' }, { status: 404 })
    return new Response(stored, {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=1800' },
    })
  }

  /**
   * Follow something the catalogue does not list.
   *
   * Nobody should have to wait for a file in the repository to be edited
   * before their ETF, index or fund has a price. The symbol is checked
   * against the provider before it is accepted, so a typo is told apart from
   * a real instrument, and the quote comes straight back so the app can show
   * it without waiting for the next refresh.
   */
  /**
   * Prices for one device's holdings, straight from the provider.
   *
   * The snapshot is refreshed every two minutes and KV can lag a further
   * minute, which is fine for alerts and for browsing but not for someone
   * watching their own positions. This route reads no KV and writes none —
   * the quota that binds this Worker is untouched — and answers from a
   * fifteen-second memo, so ten phones watching the same stock cost the
   * provider one request, not ten.
   */
  if (path === '/v1/live' && request.method === 'GET') {
    const symbols = [
      ...new Set(
        (url.searchParams.get('symbols') ?? '')
          .split(',')
          .map((symbol) => symbol.trim().toUpperCase())
          .filter((symbol) => SYMBOL_SHAPE.test(symbol)),
      ),
    ].slice(0, 40)
    const quotes = await liveQuotes(symbols)
    return Response.json(
      { at: new Date().toISOString(), quotes },
      { headers: { 'cache-control': 'no-store' } },
    )
  }

  /**
   * Any instrument by name, beyond the catalogue: Tel Aviv shares and funds,
   * ETFs anywhere, mutual funds, indices, crypto. Costs one provider request
   * per new query and no KV at all, so it is safe to call as someone types.
   */
  if (path === '/v1/search' && request.method === 'GET') {
    const query = (url.searchParams.get('q') ?? '').trim()
    if (query.length < 2 || query.length > 40) return Response.json({ hits: [] })
    try {
      const hits = await searchInstruments(query, (symbol) => SYMBOL_SHAPE.test(symbol))
      // An empty answer is not cached: it may be the provider having a bad
      // minute, and a cached nothing would hide a real fund for ten minutes.
      return Response.json(
        { hits },
        { headers: { 'cache-control': hits.length ? 'public, max-age=300' : 'no-store' } },
      )
    } catch (error) {
      return Response.json({ hits: [], error: String(error) }, { status: 502 })
    }
  }

  if (path === '/v1/track' && request.method === 'POST') {
    const { symbol: raw } = (await request.json().catch(() => ({}))) as { symbol?: string }
    const symbol = typeof raw === 'string' ? raw.trim().toUpperCase() : ''

    if (!SYMBOL_SHAPE.test(symbol)) {
      return Response.json({ ok: false, reason: 'shape' }, { status: 400 })
    }

    const { quotes, unknown } = await follow(env, [symbol])
    if (unknown.includes(symbol)) {
      return Response.json({ ok: false, reason: 'unknown' }, { status: 404 })
    }
    return Response.json({
      ok: true,
      known: universe.symbols.includes(symbol),
      quote: quotes[symbol] ?? null,
    })
  }

  /**
   * The app says what it holds, once a session.
   *
   * That is what makes "fetched every run" true for everyone, not only for
   * people who switched on push or sync: a holding in a browser that never
   * told the server about itself would otherwise wait for its slice of the
   * catalogue to come round. Anything missing from the snapshot is fetched on
   * the spot and answered, so a restored backup full of unusual symbols has
   * prices on the first screen.
   */
  if (path === '/v1/follow' && request.method === 'POST') {
    const { symbols: raw } = (await request.json().catch(() => ({}))) as { symbols?: unknown }
    const symbols = Array.isArray(raw)
      ? [...new Set(raw.filter((x): x is string => typeof x === 'string'))]
          .map((x) => x.trim().toUpperCase())
          .filter((x) => SYMBOL_SHAPE.test(x))
          .slice(0, 60)
      : []

    const { quotes, fetched, unknown } = await follow(env, symbols)
    // The app already has the snapshot; it only needs what was not in it.
    return Response.json({
      ok: true,
      quotes: Object.fromEntries(fetched.map((symbol) => [symbol, quotes[symbol]])),
      unknown,
    })
  }

  if (path === '/v1/register' && request.method === 'POST') {
    const body = (await request.json()) as Partial<Registration>
    if (!body?.subscription?.endpoint || !Array.isArray(body.alerts)) {
      return Response.json({ error: 'bad registration' }, { status: 400 })
    }

    const id = await subscriptionId(body.subscription.endpoint)
    const registration: Registration = {
      device: typeof body.device === 'string' ? body.device.slice(0, 40) : 'device',
      subscription: body.subscription,
      alerts: body.alerts.slice(0, 200),
      updatedAt: new Date().toISOString(),
    }
    await env.STORE.put(SUB_PREFIX + id, JSON.stringify(registration))
    return Response.json({ ok: true, id, alerts: registration.alerts.length })
  }

  if (path === '/v1/unregister' && request.method === 'POST') {
    const { endpoint } = (await request.json()) as { endpoint?: string }
    if (!endpoint) return Response.json({ error: 'endpoint required' }, { status: 400 })

    const id = await subscriptionId(endpoint)
    await env.STORE.delete(SUB_PREFIX + id)
    await env.STORE.delete(STATE_PREFIX + id)
    return Response.json({ ok: true })
  }

  // Sends one notification to a single device, so a user can prove their own
  // setup works without waiting for the market to move.
  if (path === '/v1/test-push' && request.method === 'POST') {
    const { endpoint } = (await request.json()) as { endpoint?: string }
    if (!endpoint) return Response.json({ error: 'endpoint required' }, { status: 400 })
    if (!env.VAPID_PRIVATE_KEY) {
      return Response.json({ error: 'push not configured' }, { status: 503 })
    }

    const id = await subscriptionId(endpoint)
    const stored = await env.STORE.get(SUB_PREFIX + id)
    if (!stored) return Response.json({ error: 'not registered' }, { status: 404 })

    const registration = JSON.parse(stored) as Registration
    const response = await push(env, registration.subscription, {
      title: 'מניות — בדיקה',
      body: `ההתראות עובדות. ${registration.alerts.length} גבולות רשומים למכשיר הזה.`,
      tag: 'test',
      url: APP_URL,
    })
    return Response.json({ ok: response.ok, status: response.status })
  }

  // Recent sends, so what the scheduler did can be seen without triggering a
  // cycle — the only way to measure real end-to-end latency.
  if (path === '/v1/admin/log' && request.method === 'GET') {
    if (!env.ADMIN_TOKEN || request.headers.get('x-admin-token') !== env.ADMIN_TOKEN) {
      return Response.json({ error: 'not found' }, { status: 404 })
    }
    return Response.json({ sends: await readLog(env) })
  }

  // Runs a full cycle on demand and says exactly what it decided for every
  // threshold. Markets are shut most of the time, so without this the only
  // way to check the alert logic against real prices is to wait for one to
  // move. Guarded by a secret; absent the secret the route does not exist.
  if (path === '/v1/admin/run' && request.method === 'POST') {
    if (!env.ADMIN_TOKEN || request.headers.get('x-admin-token') !== env.ADMIN_TOKEN) {
      return Response.json({ error: 'not found' }, { status: 404 })
    }
    if (url.searchParams.get('earnings') === '1') {
      // Returns the reason on failure: a silent null is useless when the
      // question is whether a new key works.
      if (!env.ALPHAVANTAGE_KEY) {
        return Response.json({ configured: false, error: 'no key set' })
      }
      try {
        const outcome = await fetchEarnings(
          env.ALPHAVANTAGE_KEY,
          universe.symbols,
          await watchedSymbols(env),
        )
        if (outcome.feed) await env.STORE.put(KEY_EARNINGS, JSON.stringify(outcome.feed))
        return Response.json({
          configured: true,
          note: outcome.note,
          requestsUsed: outcome.requestsUsed,
          earnings: outcome.feed
            ? { count: outcome.feed.count, updatedAt: outcome.feed.updatedAt }
            : null,
          sample: outcome.feed ? Object.entries(outcome.feed.earnings).slice(0, 5) : [],
        })
      } catch (error) {
        return Response.json({ configured: true, earnings: null, error: String(error) })
      }
    }
    // Catalogue maintenance: which of these symbols the provider prices, and
    // under what names. Stores nothing. Exists because this repository's
    // container is rate-limited by the provider and the Worker is not.
    if (url.searchParams.get('resolve')) {
      const wanted = url.searchParams
        .get('resolve')!
        .split(',')
        .map((symbol) => symbol.trim().toUpperCase())
        .filter((symbol) => SYMBOL_SHAPE.test(symbol))
        .slice(0, 400)
      const { quotes, stats } = await fetchQuotes(wanted)
      return Response.json({ stats, quotes })
    }
    const dryRun = url.searchParams.get('dry') === '1'
    const { snapshot: _, ...report } = await runCycle(env, dryRun)
    return Response.json(report)
  }

  const portfolioMatch = path.match(/^\/v1\/portfolio\/([^/]+)$/)
  if (portfolioMatch) {
    const code = decodeURIComponent(portfolioMatch[1]).toUpperCase()
    if (!SYNC_CODE.test(code)) {
      return Response.json({ error: 'bad sync code' }, { status: 400 })
    }

    if (request.method === 'GET') {
      const stored = await env.STORE.get(PORTFOLIO_PREFIX + code)
      if (!stored) return Response.json({ error: 'not found' }, { status: 404 })
      return new Response(stored, { headers: { 'content-type': 'application/json' } })
    }

    if (request.method === 'PUT') {
      const body = await request.text()
      // A portfolio is small; anything large is a mistake or an abuse.
      if (body.length > 256 * 1024) {
        return Response.json({ error: 'too large' }, { status: 413 })
      }
      try {
        JSON.parse(body)
      } catch {
        return Response.json({ error: 'not json' }, { status: 400 })
      }
      await env.STORE.put(PORTFOLIO_PREFIX + code, body)
      return Response.json({ ok: true, savedAt: new Date().toISOString() })
    }
  }

  return Response.json({ error: 'not found' }, { status: 404 })
}

/* ----------------------------------------------------------------- cron */

/** What one cycle decided, per threshold. Returned by the admin endpoint. */
export type CycleReport = {
  refreshed: { count: number; updatedAt: string } | null
  /** How the fetch went: so a provider refusing us shows up as a number. */
  fetch: RefreshReport | null
  devices: number
  pushConfigured: boolean
  /** KV writes this cycle made. The free plan allows a thousand a day. */
  writes: number
  decisions: Array<{
    device: string
    symbol: string
    price: number | null
    low: number | null
    high: number | null
    side: 'low' | 'high' | null
    action: 'sent' | 'already-breached' | 'inside-band' | 'no-price' | 'dry-run'
    status?: number
  }>
}

/**
 * One pass: refresh prices, then notify anyone whose threshold was crossed.
 *
 * Alerts fire on the transition into a breach. Which side each device is
 * already on lives in KV, so a crossing notifies once and only clears when
 * the price comes back inside the band.
 *
 * This lists the registrations once and hands their symbols to the price
 * refresh, rather than letting the refresh list them again; and it writes a
 * device's breach state only when that state actually changed, which on
 * almost every run it has not.
 */
async function runCycle(
  env: Env,
  dryRun = false,
  trigger: 'cron' | 'request' | 'admin' = 'admin',
): Promise<CycleReport & { snapshot: PriceSnapshot | null }> {
  const listed = await env.STORE.list({ prefix: SUB_PREFIX })
  const registrations: Array<{ id: string; key: string; registration: Registration }> = []
  for (const key of listed.keys) {
    const stored = await env.STORE.get(key.name)
    if (!stored) continue
    registrations.push({
      id: key.name.slice(SUB_PREFIX.length),
      key: key.name,
      registration: JSON.parse(stored) as Registration,
    })
  }

  const alertSymbols = registrations.flatMap(({ registration }) =>
    (registration.alerts ?? []).map((alert) => alert.symbol),
  )
  const refresh = await refreshPrices(env, alertSymbols)
  const snapshot = refresh.snapshot

  const report: CycleReport = {
    refreshed: snapshot ? { count: snapshot.count, updatedAt: snapshot.updatedAt } : null,
    fetch: refresh.report,
    devices: registrations.length,
    pushConfigured: Boolean(env.VAPID_PRIVATE_KEY),
    writes: refresh.wrote ? 1 : 0,
    decisions: [],
  }

  if (!snapshot || !env.VAPID_PRIVATE_KEY) return { ...report, snapshot }

  for (const { id, key, registration } of registrations) {
    const previous = JSON.parse((await env.STORE.get(STATE_PREFIX + id)) ?? '{}') as Record<
      string,
      'low' | 'high'
    >
    const next: Record<string, 'low' | 'high'> = {}
    let gone = false

    for (const alert of registration.alerts) {
      const quote = snapshot.quotes[alert.symbol]
      const base = {
        device: registration.device,
        symbol: alert.symbol,
        low: alert.low,
        high: alert.high,
      }

      // Without a live price there is nothing to compare, so the old side is
      // carried forward rather than silently cleared.
      if (!quote) {
        if (previous[alert.symbol]) next[alert.symbol] = previous[alert.symbol]
        report.decisions.push({ ...base, price: null, side: null, action: 'no-price' })
        continue
      }

      const side = sideFor(alert, quote.price) ?? null
      if (side) next[alert.symbol] = side

      if (!side) {
        report.decisions.push({ ...base, price: quote.price, side, action: 'inside-band' })
        continue
      }
      if (previous[alert.symbol] === side) {
        report.decisions.push({ ...base, price: quote.price, side, action: 'already-breached' })
        continue
      }
      if (dryRun) {
        report.decisions.push({ ...base, price: quote.price, side, action: 'dry-run' })
        continue
      }

      const threshold = side === 'high' ? alert.high : alert.low
      const label = labelFor(alert)
      const response = await push(env, registration.subscription, {
        title: `${label} ${side === 'high' ? '▲' : '▼'}`,
        body:
          `${label} ${side === 'high' ? 'עלתה אל מעל' : 'ירדה אל מתחת'} ` +
          `ל־${money(threshold, quote.currency)}. המחיר כעת ${money(quote.price, quote.currency)}.`,
        tag: `${alert.symbol}:${side}`,
        url: APP_URL,
      })
      report.decisions.push({
        ...base,
        price: quote.price,
        side,
        action: 'sent',
        status: response.status,
      })
      await appendLog(env, {
        at: new Date().toISOString(),
        // The id, not the device's own name for itself. The log exists to
        // measure how long an alert takes, and that needs one device told
        // apart from another — not whose phone it is. Anyone holding the
        // admin token can read this, so it carries as little as it can.
        device: id.slice(0, 8),
        symbol: alert.symbol,
        side,
        price: quote.price,
        status: response.status,
        trigger,
      })
      report.writes += 1

      // The browser threw this subscription away; stop writing to it.
      if (response.status === 404 || response.status === 410) {
        gone = true
        break
      }
    }

    // A dry run must leave the record of what is already breached alone,
    // or the next real run would stay silent about a live crossing.
    if (dryRun) continue

    if (gone) {
      await env.STORE.delete(key)
      await env.STORE.delete(STATE_PREFIX + id)
    } else if (canonical(previous) !== canonical(next)) {
      await env.STORE.put(STATE_PREFIX + id, JSON.stringify(next))
      report.writes += 1
    }
  }

  return { ...report, snapshot }
}

/** Key order must not make two equal states look different. */
function canonical(state: Record<string, string>): string {
  return JSON.stringify(Object.entries(state).sort(([a], [b]) => a.localeCompare(b)))
}

/**
 * The cron's own window: weekdays, 07:00 to 22:59 UTC. Tel Aviv opens first
 * (it trades Monday to Friday since January 2026, from 06:59 or 07:59 UTC
 * depending on Israeli summer time) and the US session runs to the end, in
 * both EST and EDT. Must match the cron in wrangler.toml.
 */
function inSession(now: Date): boolean {
  const day = now.getUTCDay()
  const hour = now.getUTCHours()
  return day >= 1 && day <= 5 && hour >= 7 && hour <= 22
}

/**
 * Which two-minute wake-ups do work. The world trades in three shifts and
 * each gets the cadence it needs within the KV budget (a run is one list and
 * one write; the free plan allows a thousand of each a day):
 *
 *  - weekdays 07:00-22:59 UTC, every run: Europe, Tel Aviv, the US — 480;
 *  - every night 23:00-06:59 UTC, every fourth minute: Sydney, Tokyo, Seoul,
 *    Hong Kong, Shanghai, Mumbai, and crypto — 120;
 *  - weekend days 07:00-22:59 UTC, every tenth minute: crypto only — 96.
 *
 * At most 600 runs on a weekday and 216 on a weekend day. Monday's Asia
 * opens on Sunday at 23:00 UTC, which the overnight shift covers.
 */
export function shouldRun(now: Date): boolean {
  const day = now.getUTCDay()
  const hour = now.getUTCHours()
  const minute = now.getUTCMinutes()
  const weekday = day >= 1 && day <= 5
  if (weekday && hour >= 7 && hour <= 22) return true
  if (hour >= 23 || hour <= 6) return minute % 4 === 0
  return minute % 10 === 0
}

/**
 * Before New York opens, only some of the catalogue is moving: Tel Aviv,
 * currencies, futures and crypto. Rotating the US stocks then fetches the
 * same closed prices again and again, and spends provider requests that a
 * 429 would punish. So the morning rotates only what is actually trading.
 * Followed symbols are fetched every run regardless, whatever they are.
 */
function usOpen(now: Date): boolean {
  return now.getUTCDay() >= 1 && now.getUTCDay() <= 5 && now.getUTCHours() >= 13
}

/**
 * Everything except a plain US ticker (AAPL, BRK-B): Tel Aviv, Tokyo, London
 * and every other suffixed listing, indices, currencies, futures, crypto.
 * Those are what can move while New York is shut — overnight that is Asia,
 * in the morning Europe and Tel Aviv — and there are only about 130 of them
 * in the catalogue, so rotating all of them costs a handful of batches.
 */
function tradesBeforeNewYork(symbol: string): boolean {
  return !/^[A-Z]{1,5}(-[A-Z])?$/.test(symbol)
}

/**
 * Keeps one isolate from starting a request-triggered cycle more than once
 * every ninety seconds, however many people open the app at once. Not a
 * global lock — two isolates can still both run — but it removes the common
 * case, which is one phone polling while the cron is late.
 */
let lastRequestCycle = 0
async function claimRequestCycle(): Promise<boolean> {
  if (Date.now() - lastRequestCycle < 90_000) return false
  lastRequestCycle = Date.now()
  return true
}

/** Must match the earnings entry in wrangler.toml, or it never runs. */
const EARNINGS_CRON = '23 10 * * *'

/**
 * Refreshes the earnings calendar. Quiet when no key is configured, because
 * that is a normal state and the app already copes with no calendar at all.
 */
async function refreshEarnings(env: Env): Promise<EarningsFeed | null> {
  if (!env.ALPHAVANTAGE_KEY) {
    console.error('no earnings key configured; skipping')
    return null
  }

  try {
    const outcome = await fetchEarnings(
      env.ALPHAVANTAGE_KEY,
      universe.symbols,
      await watchedSymbols(env),
    )
    if (!outcome.feed) {
      console.error(`earnings not updated: ${outcome.note}`)
      return null
    }
    await env.STORE.put(KEY_EARNINGS, JSON.stringify(outcome.feed))
    console.error(`earnings: ${outcome.note}`)
    return outcome.feed
  } catch (error) {
    // A calendar that fails to refresh must never take prices or alerts down.
    console.error('earnings refresh failed:', String(error))
    return null
  }
}

/**
 * Symbols someone is actually following: push thresholds, plus everything an
 * app has reported holding. The earnings budget is small, so it is spent on
 * these first. Runs once a day, so its single list is cheap.
 */
async function watchedSymbols(env: Env): Promise<string[]> {
  const symbols = new Set<string>(Object.keys(await readFollowed(env)))

  const subs = await env.STORE.list({ prefix: SUB_PREFIX })
  for (const key of subs.keys) {
    const stored = await env.STORE.get(key.name)
    if (!stored) continue
    for (const alert of (JSON.parse(stored) as Registration).alerts ?? []) {
      if (alert.symbol) symbols.add(alert.symbol)
    }
  }

  return [...symbols]
}

type RefreshReport = FetchStats & {
  /** Fetched every run: alert symbols, exchange rates, held symbols. */
  followed: number
  /** This run's share of the rest of the catalogue. */
  rotated: number
  slice: string
}

/**
 * Fetches a run's worth of quotes and merges them into the stored snapshot.
 *
 * Followed symbols — a push threshold, anything an app reported holding, a
 * symbol asked for by hand, and the exchange rates — are fetched every
 * single run. The rest of the catalogue rotates a slice at a time, chosen by
 * the clock so no cursor has to be stored, and keeps whatever price it last
 * had in between. That is what lets the catalogue be large without an alert
 * ever waiting behind it.
 *
 * No list operations here: the cycle that calls this already listed the
 * registrations and passes their symbols in.
 */
async function refreshPrices(
  env: Env,
  alertSymbols: string[] = [],
): Promise<{ snapshot: PriceSnapshot | null; report: RefreshReport | null; wrote: boolean }> {
  const previous = await readPrices(env)
  const followedMap = await readFollowed(env)

  const byRecency = Object.entries(followedMap)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([symbol]) => symbol)
  const followed = [...new Set([...alertSymbols, ...ALWAYS, ...byRecency])].slice(0, MAX_FOLLOWED)
  const followedSet = new Set(followed)

  const now = new Date()
  const rest = universe.symbols.filter(
    (symbol) => !followedSet.has(symbol) && (usOpen(now) || tradesBeforeNewYork(symbol)),
  )
  const rotateBatches = Math.max(1, BATCHES_PER_RUN - Math.ceil(followed.length / 20))
  const sliceSize = rotateBatches * 20
  const slices = Math.max(1, Math.ceil(rest.length / sliceSize))
  // Two minutes is the cron interval, so consecutive runs take the next slice.
  const index = Math.floor(Date.now() / 120_000) % slices
  const slice = rest.slice(index * sliceSize, (index + 1) * sliceSize)

  const wanted = [...followed, ...slice]
  const { quotes: fresh, stats } = await fetchQuotes(wanted)
  const report: RefreshReport = {
    ...stats,
    followed: followed.length,
    rotated: slice.length,
    slice: `${index + 1}/${slices}`,
  }

  // A run that got almost nothing means the provider is refusing, not that
  // every price vanished. Keep what we had and spend no write on it.
  if (stats.got < wanted.length / 2) {
    console.error(`only ${stats.got} of ${wanted.length} resolved; keeping the previous snapshot`)
    return { snapshot: previous, report, wrote: false }
  }

  // Merged by trade time, not by arrival: an answer from a stale cache must
  // not walk a price backwards.
  const quotes: Record<string, Quote> = { ...(previous?.quotes ?? {}) }
  for (const [symbol, quote] of Object.entries(fresh)) quotes[symbol] = newer(quotes[symbol], quote)
  const snapshot: PriceSnapshot = {
    updatedAt: new Date().toISOString(),
    count: Object.keys(quotes).length,
    quotes,
  }

  await env.STORE.put(KEY_PRICES, JSON.stringify(snapshot))
  return { snapshot, report, wrote: true }
}

/** Symbols someone holds or asked for, each with when it was last mentioned. */
async function readFollowed(env: Env): Promise<Record<string, string>> {
  const parse = (text: string | null): Record<string, string> => {
    try {
      return text ? (JSON.parse(text) as Record<string, string>) : {}
    } catch {
      return {}
    }
  }
  const followed = await env.STORE.get(KEY_FOLLOWED)
  // Before the map had this name it was "extra". Read it until the first
  // write moves it over.
  return followed === null
    ? parse(await env.STORE.get(KEY_EXTRA))
    : parse(followed)
}

/**
 * Records that these symbols are held or wanted. Writes only when something
 * is new or its last mention is older than twelve hours — an app opening for
 * the fortieth time today is not worth one of a thousand daily writes.
 * Anything not mentioned for three weeks is dropped.
 */
async function rememberFollowed(env: Env, symbols: string[]): Promise<boolean> {
  const map = await readFollowed(env)
  const now = Date.now()
  let changed = false

  for (const symbol of symbols) {
    const at = map[symbol]
    if (!at || now - Date.parse(at) > FOLLOWED_REFRESH_HOURS * 3_600_000) {
      map[symbol] = new Date(now).toISOString()
      changed = true
    }
  }

  const cutoff = now - FOLLOWED_TTL_DAYS * 86_400_000
  const kept = Object.entries(map)
    .filter(([, at]) => Date.parse(at) > cutoff)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, MAX_FOLLOWED)
  if (kept.length !== Object.keys(map).length) changed = true
  if (!changed) return false

  await env.STORE.put(KEY_FOLLOWED, JSON.stringify(Object.fromEntries(kept)))
  if ((await env.STORE.get(KEY_EXTRA)) !== null) await env.STORE.delete(KEY_EXTRA)
  return true
}

/**
 * Follows symbols, answering with a quote for each one that exists. Anything
 * not yet in the snapshot is fetched now and stored, so the app has a price
 * on the first screen rather than after a rotation it cannot see. Symbols
 * the provider does not know come back as unknown and are not followed.
 */
async function follow(
  env: Env,
  symbols: string[],
): Promise<{ quotes: Record<string, Quote>; fetched: string[]; unknown: string[] }> {
  if (symbols.length === 0) return { quotes: {}, fetched: [], unknown: [] }

  const snapshot = await readPrices(env)
  const quotes: Record<string, Quote> = {}
  const missing: string[] = []
  for (const symbol of symbols) {
    const quote = snapshot?.quotes[symbol]
    if (quote) quotes[symbol] = quote
    else missing.push(symbol)
  }

  const fetched: string[] = []
  if (missing.length > 0) {
    const { quotes: found } = await fetchQuotes(missing)
    Object.assign(quotes, found)
    fetched.push(...Object.keys(found))
    if (snapshot && fetched.length > 0) {
      for (const [symbol, quote] of Object.entries(found)) {
        snapshot.quotes[symbol] = newer(snapshot.quotes[symbol], quote)
      }
      snapshot.count = Object.keys(snapshot.quotes).length
      await env.STORE.put(KEY_PRICES, JSON.stringify(snapshot))
    }
  }

  const known = symbols.filter((symbol) => quotes[symbol])
  await rememberFollowed(env, known)

  return {
    quotes,
    fetched,
    unknown: symbols.filter((symbol) => !quotes[symbol]),
  }
}

/**
 * What a notification calls the stock. A Hebrew name when the app sent one —
 * "לאומי" reads better on a lock screen than "LUMI.TA" — and the ticker
 * otherwise. A Latin company name is not used: "Apple Inc. ירדה" mixes two
 * directions in a line the phone, not this app, lays out.
 */
function labelFor(alert: Alert): string {
  const name = typeof alert.name === 'string' ? alert.name.trim().slice(0, 40) : ''
  return /[\u0590-\u05ff]/.test(name) ? name : alert.symbol
}

/** Live quotes reused across requests in one isolate for this long. */
const LIVE_MEMO_MS = 15_000
const liveMemo = new Map<string, { at: number; quote: Quote }>()

async function liveQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const now = Date.now()
  const out: Record<string, Quote> = {}
  const stale: string[] = []
  for (const symbol of symbols) {
    const memo = liveMemo.get(symbol)
    if (memo && now - memo.at < LIVE_MEMO_MS) out[symbol] = memo.quote
    else stale.push(symbol)
  }
  if (stale.length > 0) {
    const { quotes } = await fetchQuotes(stale)
    for (const [symbol, quote] of Object.entries(quotes)) {
      const best = newer(liveMemo.get(symbol)?.quote, quote)
      liveMemo.set(symbol, { at: now, quote: best })
      out[symbol] = best
    }
    // Bounded: an isolate serving many devices must not grow without end.
    if (liveMemo.size > 2_000) liveMemo.clear()
  }
  return out
}

function ageMinutes(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 60_000
}

function sideFor(alert: Alert, price: number): 'low' | 'high' | undefined {
  if (typeof alert.high === 'number' && price >= alert.high) return 'high'
  if (typeof alert.low === 'number' && price <= alert.low) return 'low'
  return undefined
}

async function push(
  env: Env,
  subscription: PushSubscription,
  payload: { title: string; body: string; tag: string; url: string },
): Promise<Response> {
  return sendPush(subscription, JSON.stringify(payload), {
    publicKey: VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY as string,
    subject: VAPID_SUBJECT,
  })
}

/* ---------------------------------------------------------------- helpers */

async function readPrices(env: Env): Promise<PriceSnapshot | null> {
  const stored = await env.STORE.get(KEY_PRICES)
  return stored ? (JSON.parse(stored) as PriceSnapshot) : null
}

type SendRecord = {
  at: string
  device: string
  symbol: string
  side: 'low' | 'high'
  price: number
  status: number
  trigger: string
}

async function readLog(env: Env): Promise<SendRecord[]> {
  const stored = await env.STORE.get(KEY_LOG)
  try {
    const parsed = stored ? (JSON.parse(stored) as SendRecord[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function appendLog(env: Env, record: SendRecord): Promise<void> {
  const log = await readLog(env)
  log.unshift(record)
  await env.STORE.put(KEY_LOG, JSON.stringify(log.slice(0, LOG_SIZE)))
}

/** Endpoints are long and secret-ish, so they are hashed into the key. */
async function subscriptionId(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** In the instrument's own currency: a Tel Aviv share in shekels, not dollars. */
function money(value: number | null, currency = 'USD'): string {
  if (typeof value !== 'number') return '—'
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value)
  } catch {
    // An unrecognised currency code still deserves a readable number.
    return `${value.toFixed(2)} ${currency}`
  }
}

/** The app is served from a different origin, so every answer needs these. */
function cors(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', '*')
  headers.set('access-control-allow-methods', 'GET, POST, PUT, OPTIONS')
  headers.set('access-control-allow-headers', 'content-type')
  headers.set('access-control-max-age', '86400')
  return new Response(response.body, { status: response.status, headers })
}
