import type { Holding, PriceFeed, Quote } from '../types'

/**
 * Where prices come from.
 *
 * The quote provider sends no CORS headers, so a page cannot call it directly.
 * The Worker fetches on the page's behalf and answers with headers a browser
 * accepts. It refreshes every two minutes while US markets are open, and
 * refreshes on demand if a request finds the snapshot stale — so a missed
 * schedule costs freshness, never service.
 */
const FEED_URL = 'https://menayot.talfarage3331.workers.dev/v1/prices'

const TIMEOUT_MS = 15_000

/** Fetches the current price feed. Throws on network or parse failure. */
export async function fetchPriceFeed(): Promise<PriceFeed> {
  const response = await fetch(FEED_URL, {
    // The Worker sets its own short cache header; asking for a revalidation
    // keeps a backgrounded phone from showing minutes-old numbers.
    cache: 'no-cache',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })

  if (!response.ok) throw new Error(`price feed returned ${response.status}`)

  const body = (await response.json()) as unknown
  if (!isPriceFeed(body)) throw new Error('price feed is malformed')

  return body
}

/**
 * The price to value a holding at: the live quote when the feed covers the
 * symbol, otherwise whatever was typed in by hand, otherwise the buy price
 * (which values the position at cost and shows no gain or loss).
 */
export function priceFor(holding: Holding, quotes: Record<string, Quote>): number {
  const quote = quotes[holding.symbol]
  if (quote) return quote.price
  if (holding.manualPrice !== null) return holding.manualPrice
  return holding.buyPrice
}

/** True when this holding's price comes from the feed rather than by hand. */
export function isLive(holding: Holding, quotes: Record<string, Quote>): boolean {
  return holding.symbol in quotes
}

function isPriceFeed(value: unknown): value is PriceFeed {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.updatedAt === 'string' &&
    typeof candidate.quotes === 'object' &&
    candidate.quotes !== null
  )
}

const LIVE_URL = 'https://menayot.talfarage3331.workers.dev/v1/live'

/**
 * Current quotes for a handful of symbols, fetched by the server straight
 * from the provider rather than read from the two-minute snapshot. For the
 * holdings someone is looking at; never for the whole catalogue.
 */
export async function fetchLiveQuotes(
  symbols: string[],
): Promise<{ at: string; quotes: Record<string, Quote> }> {
  const response = await fetch(`${LIVE_URL}?symbols=${symbols.map(encodeURIComponent).join(',')}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`live quotes returned ${response.status}`)
  const body = (await response.json()) as { at?: string; quotes?: Record<string, Quote> }
  return { at: body.at ?? new Date().toISOString(), quotes: body.quotes ?? {} }
}

/**
 * Lays one set of quotes over another, keeping whichever comes from the later
 * trade. The live route and the snapshot can each be the fresher one, and a
 * quote served late from a cache must never step a price back in time — an
 * alert band near the price would see it cross, uncross and cross again.
 */
export function mergeByTradeTime(
  base: Record<string, Quote>,
  over: Record<string, Quote>,
): Record<string, Quote> {
  const out = { ...base }
  for (const [symbol, quote] of Object.entries(over)) {
    const current = out[symbol]
    const older =
      current && typeof current.at === 'number' && typeof quote.at === 'number' && quote.at < current.at
    if (!older) out[symbol] = quote
  }
  return out
}
