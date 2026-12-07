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
/**
 * How many requests are in flight at once. Firing all eighteen together is
 * the kind of burst a provider answers with 429; a few at a time is barely
 * slower, since each takes about 60ms.
 */
const CONCURRENCY = 5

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

export type FetchStats = {
  wanted: number
  got: number
  batches: number
  failedBatches: number
  /** HTTP statuses of failed batches, so a 429 is told apart from a timeout. */
  failures: string[]
}

export async function fetchQuotes(
  symbols: string[],
): Promise<{ quotes: Record<string, Quote>; stats: FetchStats }> {
  const quotes: Record<string, Quote> = {}
  const failures: string[] = []
  const batches = chunk(symbols, BATCH_SIZE)

  for (const group of chunk(batches, CONCURRENCY)) {
    const results = await Promise.allSettled(group.map(fetchBatch))
    for (const result of results) {
      if (result.status === 'fulfilled') Object.assign(quotes, result.value)
      else failures.push(String(result.reason?.message ?? result.reason).slice(0, 40))
    }
  }

  return {
    quotes,
    stats: {
      wanted: symbols.length,
      got: Object.keys(quotes).length,
      batches: batches.length,
      failedBatches: failures.length,
      failures,
    },
  }
}

/**
 * Some exchanges quote in a hundredth of their currency: Tel Aviv in agorot
 * (ILA), London in pence (GBp), Johannesburg in cents (ZAc). Left alone, a
 * Teva share at 6,000 agorot would read as ₪6,000. Every price is brought to
 * the main unit here, once, so nothing downstream has to know.
 */
const MINOR_UNITS: Record<string, string> = { ILA: 'ILS', GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR' }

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

    const rawCurrency = typeof meta?.currency === 'string' ? meta.currency : 'USD'
    const major = MINOR_UNITS[rawCurrency]
    const scale = major ? 0.01 : 1
    const scaled = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? round(value * scale) : null

    quotes[symbol] = {
      price: scaled(price) as number,
      previousClose: scaled(meta?.chartPreviousClose),
      currency: major ?? rawCurrency,
      name: displayName(meta),
      at: typeof meta?.regularMarketTime === 'number' ? meta.regularMarketTime : null,
      dayHigh: scaled(meta?.regularMarketDayHigh),
      dayLow: scaled(meta?.regularMarketDayLow),
      yearHigh: scaled(meta?.fiftyTwoWeekHigh),
      yearLow: scaled(meta?.fiftyTwoWeekLow),
      volume: typeof meta?.regularMarketVolume === 'number' ? meta.regularMarketVolume : null,
      exchange: typeof meta?.fullExchangeName === 'string' ? meta.fullExchangeName : null,
    }
  }
  return quotes
}

/**
 * The long name first: "Bank Leumi le-Israel B.M." rather than "BK LEUMI LE
 * ISRAEL", and for a fund the fund itself rather than its manager — every
 * KSM fund's short name is "KSM MUTUAL FUNDS", which tells forty funds apart
 * not at all. A fund's long name opens with its manager's legal name and a
 * dash; what follows is the part that names the fund.
 */
function displayName(meta: Record<string, unknown> | undefined): string {
  const long = typeof meta?.longName === 'string' ? meta.longName.trim() : ''
  const short = typeof meta?.shortName === 'string' ? meta.shortName.trim() : ''
  const name = long || short
  // A space before the dash marks the manager's name off — "Ltd. -KSM" is
  // written both ways — while "TA-35" has none and stays whole.
  const parts = name.split(/\s+-\s*/)
  return (parts.length > 1 ? parts.slice(1).join(' - ') : name).trim()
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000
}
