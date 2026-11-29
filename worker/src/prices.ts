/**
 * Quotes, fetched straight from the Worker.
 *
 * This is the whole reason the Worker is worth having for prices: the same
 * provider that a GitHub runner reaches erratically answers here in about
 * 60ms, and Cloudflare actually honours its cron. The browser still cannot
 * call the provider itself — it sends no CORS headers — so the Worker fetches
 * and serves the result with headers a browser will accept.
 */

/** The provider rejects more than 20 symbols in one request. */
const BATCH_SIZE = 20
const TIMEOUT_MS = 15_000

export type Quote = {
  price: number
  previousClose: number | null
  currency: string
  name: string
  at: number | null
  dayHigh: number | null
  dayLow: number | null
  yearHigh: number | null
  yearLow: number | null
  volume: number | null
  exchange: string | null
}

export type PriceSnapshot = {
  updatedAt: string
  count: number
  quotes: Record<string, Quote>
}

export async function fetchQuotes(symbols: string[]): Promise<PriceSnapshot> {
  const quotes: Record<string, Quote> = {}

  // Batches run together: they are independent, and a cron minute is short.
  const batches = chunk(symbols, BATCH_SIZE)
  const results = await Promise.allSettled(batches.map(fetchBatch))

  for (const result of results) {
    if (result.status === 'fulfilled') Object.assign(quotes, result.value)
  }

  return {
    updatedAt: new Date().toISOString(),
    count: Object.keys(quotes).length,
    quotes,
  }
}

async function fetchBatch(symbols: string[]): Promise<Record<string, Quote>> {
  const url =
    'https://query1.finance.yahoo.com/v7/finance/spark' +
    `?symbols=${symbols.map(encodeURIComponent).join(',')}&range=1d&interval=1d`

  const response = await fetch(url, {
    headers: {
      'user-agent': 'menayot-worker (+https://github.com/talfarage3331/menayot)',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const body = (await response.json()) as {
    spark?: { result?: Array<{ response?: Array<{ meta?: Record<string, unknown> }> }> }
  }

  const quotes: Record<string, Quote> = {}
  for (const entry of body?.spark?.result ?? []) {
    const meta = entry?.response?.[0]?.meta
    const symbol = meta?.symbol
    const price = meta?.regularMarketPrice

    // A handful of perfectly valid tickers come back with no price at all.
    // Skipping them beats publishing a hole dressed up as a number.
    if (typeof symbol !== 'string' || typeof price !== 'number') continue

    quotes[symbol] = {
      price: round(price),
      previousClose: round(meta?.chartPreviousClose),
      currency: typeof meta?.currency === 'string' ? meta.currency : 'USD',
      name:
        (typeof meta?.shortName === 'string' && meta.shortName) ||
        (typeof meta?.longName === 'string' && meta.longName) ||
        '',
      at: typeof meta?.regularMarketTime === 'number' ? meta.regularMarketTime : null,
      dayHigh: round(meta?.regularMarketDayHigh),
      dayLow: round(meta?.regularMarketDayLow),
      yearHigh: round(meta?.fiftyTwoWeekHigh),
      yearLow: round(meta?.fiftyTwoWeekLow),
      volume: typeof meta?.regularMarketVolume === 'number' ? meta.regularMarketVolume : null,
      exchange: typeof meta?.fullExchangeName === 'string' ? meta.fullExchangeName : null,
    }
  }
  return quotes
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function round(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 10000) / 10000
    : null
}
