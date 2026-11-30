import { fetchQuotes, type PriceSnapshot } from './prices'
import { sendPush, type PushSubscription } from './push'
import { fetchEarnings, type EarningsFeed } from './earnings'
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
const KEY_EXTRA = 'extra'

/**
 * A Workers invocation on the free plan may make 50 subrequests, and the
 * quote provider takes 20 symbols per request. The catalogue is far larger
 * than that, so each run fetches everything anyone actually follows plus one
 * rotating slice of the rest. Alerts are therefore never delayed by the size
 * of the catalogue, and the catalogue is still current within a few minutes.
 */
const BATCHES_PER_RUN = 18
const SLICE_SIZE = BATCHES_PER_RUN * 20
/** Symbols requested through /v1/track, newest kept when over. */
const MAX_EXTRA = 120
/** An extra nobody has asked about in this long is dropped. */
const EXTRA_TTL_DAYS = 21
/** What a symbol may look like: AAPL, BRK-B, ^GSPC, BTC-USD, GC=F, TA35.TA */
const SYMBOL_SHAPE = /^\^?[A-Z0-9][A-Z0-9.=-]{0,14}$/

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
const REFRESH_BEHIND_MINUTES = 1.5
const REFRESH_BEFORE_ANSWERING_MINUTES = 4

type Alert = { symbol: string; low: number | null; high: number | null }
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

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    // Earnings move by days, prices by seconds, so they run on their own
    // schedules rather than dragging a daily fetch into every other minute.
    if (event.cron === EARNINGS_CRON) {
      ctx.waitUntil(refreshEarnings(env))
      return
    }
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
      devices: (await env.STORE.list({ prefix: SUB_PREFIX })).keys.length,
      pushConfigured: Boolean(env.VAPID_PRIVATE_KEY),
      earningsConfigured: Boolean(env.ALPHAVANTAGE_KEY),
      catalogue: universe.symbols.length,
      requested: Object.keys(await readExtras(env)).length,
    })
  }

  if (path === '/v1/prices' && request.method === 'GET') {
    let snapshot = await readPrices(env)

    // Self-healing: with nothing stored at all, fetch before answering. If
    // the snapshot is merely stale, serve it and refresh behind the request
    // so nobody waits. This means a missed cron costs freshness, not
    // service.
    if (!snapshot || ageMinutes(snapshot.updatedAt) > REFRESH_BEFORE_ANSWERING_MINUTES) {
      const fresh = await refreshPrices(env)
      if (fresh) snapshot = fresh
      if (!snapshot) return Response.json({ error: 'no prices yet' }, { status: 503 })
    } else if (ageMinutes(snapshot.updatedAt) > REFRESH_BEHIND_MINUTES) {
      ctx.waitUntil(runCycle(env, false, 'request'))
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
  if (path === '/v1/track' && request.method === 'POST') {
    const { symbol: raw } = (await request.json().catch(() => ({}))) as { symbol?: string }
    const symbol = typeof raw === 'string' ? raw.trim().toUpperCase() : ''

    if (!SYMBOL_SHAPE.test(symbol)) {
      return Response.json({ ok: false, reason: 'shape' }, { status: 400 })
    }

    const snapshot = await readPrices(env)
    const inCatalogue = universe.symbols.includes(symbol)
    let quote = snapshot?.quotes[symbol]

    // Missing from the snapshot means either something outside the catalogue
    // or something inside it whose slice has not come round yet. Both are
    // answered the same way: ask the provider now rather than making someone
    // wait for a rotation they cannot see.
    if (!quote) {
      const probe = await fetchQuotes([symbol])
      quote = probe.quotes[symbol]
      if (!quote) return Response.json({ ok: false, reason: 'unknown' }, { status: 404 })

      if (snapshot) {
        snapshot.quotes[symbol] = quote
        snapshot.count = Object.keys(snapshot.quotes).length
        await env.STORE.put(KEY_PRICES, JSON.stringify(snapshot))
      }
    }

    // Only something outside the catalogue needs remembering; the catalogue
    // is fetched on its own account.
    if (!inCatalogue) await rememberExtra(env, symbol)

    return Response.json({ ok: true, known: inCatalogue, quote })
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
    const dryRun = url.searchParams.get('dry') === '1'
    return Response.json(await runCycle(env, dryRun))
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
  devices: number
  pushConfigured: boolean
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
 */
async function runCycle(
  env: Env,
  dryRun = false,
  trigger: 'cron' | 'request' | 'admin' = 'admin',
): Promise<CycleReport> {
  const snapshot = await refreshPrices(env)
  const listed = await env.STORE.list({ prefix: SUB_PREFIX })

  const report: CycleReport = {
    refreshed: snapshot ? { count: snapshot.count, updatedAt: snapshot.updatedAt } : null,
    devices: listed.keys.length,
    pushConfigured: Boolean(env.VAPID_PRIVATE_KEY),
    decisions: [],
  }

  if (!snapshot || !env.VAPID_PRIVATE_KEY) return report

  for (const key of listed.keys) {
    const stored = await env.STORE.get(key.name)
    if (!stored) continue

    const registration = JSON.parse(stored) as Registration
    const id = key.name.slice(SUB_PREFIX.length)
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
      const response = await push(env, registration.subscription, {
        title: `${alert.symbol} ${side === 'high' ? '▲' : '▼'}`,
        body:
          `${alert.symbol} ${side === 'high' ? 'עלתה אל מעל' : 'ירדה אל מתחת'} ` +
          `ל־${money(threshold)}. המחיר כעת ${money(quote.price)}.`,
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
      await env.STORE.delete(key.name)
      await env.STORE.delete(STATE_PREFIX + id)
    } else {
      await env.STORE.put(STATE_PREFIX + id, JSON.stringify(next))
    }
  }

  return report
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
 * Symbols someone is actually following — from push alerts and from synced
 * portfolios. The earnings budget is small, so it is spent on these first.
 */
async function watchedSymbols(env: Env): Promise<string[]> {
  const symbols = new Set<string>()

  const subs = await env.STORE.list({ prefix: SUB_PREFIX })
  for (const key of subs.keys) {
    const stored = await env.STORE.get(key.name)
    if (!stored) continue
    for (const alert of (JSON.parse(stored) as Registration).alerts ?? []) {
      if (alert.symbol) symbols.add(alert.symbol)
    }
  }

  const portfolios = await env.STORE.list({ prefix: PORTFOLIO_PREFIX })
  for (const key of portfolios.keys) {
    const stored = await env.STORE.get(key.name)
    if (!stored) continue
    try {
      const holdings = (JSON.parse(stored) as { holdings?: Array<{ symbol?: string }> }).holdings
      for (const holding of holdings ?? []) {
        if (holding.symbol) symbols.add(holding.symbol)
      }
    } catch {
      // A malformed portfolio is not worth failing the calendar over.
    }
  }

  return [...symbols]
}

/**
 * Fetches a run's worth of quotes and merges them into the stored snapshot.
 *
 * Everything someone follows — a push threshold, a synced portfolio, a symbol
 * asked for through /v1/track — is fetched every single run. The rest of the
 * catalogue rotates one slice at a time, chosen by the clock so no cursor has
 * to be stored, and keeps whatever price it last had in between. That is what
 * lets the catalogue be large without an alert ever waiting behind it.
 *
 * Returns null only when the run brought back so little that overwriting
 * would silence alerts.
 */
async function refreshPrices(env: Env): Promise<PriceSnapshot | null> {
  const previous = await readPrices(env)
  const extras = Object.keys(await readExtras(env))
  const followed = new Set([...(await watchedSymbols(env)), ...extras])

  const rest = universe.symbols.filter((symbol) => !followed.has(symbol))
  const slices = Math.max(1, Math.ceil(rest.length / SLICE_SIZE))
  // Two minutes is the cron interval, so consecutive runs take the next slice.
  const index = Math.floor(Date.now() / 120_000) % slices
  const slice = rest.slice(index * SLICE_SIZE, (index + 1) * SLICE_SIZE)

  const wanted = [...followed, ...slice]
  const fresh = await fetchQuotes(wanted)

  // A run that got almost nothing means the provider is refusing, not that
  // every price vanished.
  if (fresh.count < wanted.length / 2) {
    console.error(`only ${fresh.count} of ${wanted.length} resolved; keeping the previous snapshot`)
    return previous
  }

  const quotes = { ...(previous?.quotes ?? {}), ...fresh.quotes }
  const snapshot: PriceSnapshot = {
    updatedAt: new Date().toISOString(),
    count: Object.keys(quotes).length,
    quotes,
  }

  await env.STORE.put(KEY_PRICES, JSON.stringify(snapshot))
  return snapshot
}

/** Symbols asked for through /v1/track, each with when it was last asked for. */
async function readExtras(env: Env): Promise<Record<string, string>> {
  try {
    return JSON.parse((await env.STORE.get(KEY_EXTRA)) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

/**
 * Records interest in a symbol, keeping the most recently asked-for ones and
 * dropping any nobody has mentioned for weeks. Interest is refreshed every
 * time the app finds one of its holdings missing from the snapshot, so a
 * symbol in use never ages out.
 */
async function rememberExtra(env: Env, symbol: string): Promise<void> {
  const extras = await readExtras(env)
  extras[symbol] = new Date().toISOString()

  const cutoff = Date.now() - EXTRA_TTL_DAYS * 86_400_000
  const kept = Object.entries(extras)
    .filter(([, at]) => new Date(at).getTime() > cutoff)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, MAX_EXTRA)

  await env.STORE.put(KEY_EXTRA, JSON.stringify(Object.fromEntries(kept)))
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

function money(value: number | null): string {
  return typeof value === 'number'
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value)
    : '—'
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
