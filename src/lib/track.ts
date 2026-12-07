import type { Quote } from '../types'
import type { DirectoryEntry } from './search'

/**
 * Asking the server to follow a symbol it does not already carry.
 *
 * The catalogue covers several hundred stocks, ETFs, indices, commodities and
 * currencies, but it will never cover everything, and nobody should have to
 * wait for a file in a repository to be edited before their fund has a price.
 * The server checks the symbol against the quote provider before accepting
 * it, so a typo comes back as "unknown" rather than being followed forever.
 */
const TRACK_URL = 'https://menayot.talfarage3331.workers.dev/v1/track'

const TIMEOUT_MS = 20_000

export type TrackResult =
  | { ok: true; quote: Quote | null }
  /** The symbol is not a shape the provider could ever resolve. */
  | { ok: false; reason: 'shape' }
  /** Well-formed, but the provider has no such instrument. */
  | { ok: false; reason: 'unknown' }
  /** The server could not be reached; worth retrying. */
  | { ok: false; reason: 'offline' }

export async function requestTracking(symbol: string): Promise<TrackResult> {
  try {
    const response = await fetch(TRACK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ symbol }),
    })

    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; reason?: string; quote?: Quote | null }
      | null

    if (response.ok && body?.ok) return { ok: true, quote: body.quote ?? null }
    if (body?.reason === 'shape') return { ok: false, reason: 'shape' }
    if (body?.reason === 'unknown') return { ok: false, reason: 'unknown' }
    return { ok: false, reason: 'offline' }
  } catch {
    return { ok: false, reason: 'offline' }
  }
}

const FOLLOW_URL = 'https://menayot.talfarage3331.workers.dev/v1/follow'

/**
 * Tells the server everything this device holds, in one request.
 *
 * That is what makes the server fetch these symbols on every run rather than
 * waiting for their turn in the rotating catalogue — for everyone, not only
 * people who turned on push or sync. The answer carries a quote for anything
 * the snapshot did not have yet, and lists what the provider does not know.
 * Returns null when the server could not be reached.
 */
export async function followSymbols(
  symbols: string[],
): Promise<{ quotes: Record<string, Quote>; unknown: string[] } | null> {
  if (symbols.length === 0) return { quotes: {}, unknown: [] }
  try {
    const response = await fetch(FOLLOW_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ symbols }),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { quotes?: Record<string, Quote>; unknown?: string[] }
    return { quotes: body.quotes ?? {}, unknown: body.unknown ?? [] }
  } catch {
    return null
  }
}

const SEARCH_URL = 'https://menayot.talfarage3331.workers.dev/v1/search'

/**
 * The provider's symbol directory, through the server: any exchange, fund,
 * index or coin by name. An empty list on any failure — search is a
 * convenience, and a miss here only means fewer suggestions.
 */
export async function searchServer(query: string): Promise<DirectoryEntry[]> {
  try {
    const response = await fetch(`${SEARCH_URL}?q=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return []
    const body = (await response.json()) as { hits?: DirectoryEntry[] }
    return Array.isArray(body.hits) ? body.hits : []
  } catch {
    return []
  }
}
