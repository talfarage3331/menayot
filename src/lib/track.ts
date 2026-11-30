import type { Quote } from '../types'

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
