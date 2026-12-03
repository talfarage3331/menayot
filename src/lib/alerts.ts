import type { AlertSide, Holding, Quote } from '../types'

/** A threshold crossing worth telling the user about. */
export type Breach = {
  holdingId: string
  symbol: string
  side: AlertSide
  price: number
  threshold: number
  /** The instrument's own currency, so the message says ₪ for Tel Aviv. */
  currency: string
}

/**
 * Which side of its band each holding currently sits on. Persisting this is
 * what stops one crossing from notifying over and over: an alert fires on the
 * transition into a breach, and the slot only clears when the price comes back
 * inside the band.
 */
export type AlertState = Record<string, AlertSide | undefined>

/** Where a price sits relative to a holding's thresholds, right now. */
export function sideFor(holding: Holding, price: number): AlertSide | undefined {
  if (holding.alertHigh !== null && price >= holding.alertHigh) return 'high'
  if (holding.alertLow !== null && price <= holding.alertLow) return 'low'
  return undefined
}

/**
 * Compares current prices against the last known state and returns only newly
 * crossed thresholds, plus the state to persist. Pure: the caller decides what
 * to do with the breaches.
 */
export function detectBreaches(
  holdings: Holding[],
  quotes: Record<string, Quote>,
  previous: AlertState,
): { breaches: Breach[]; next: AlertState } {
  const breaches: Breach[] = []
  const next: AlertState = {}

  for (const holding of holdings) {
    const quote = quotes[holding.symbol]
    // Without a live price there is nothing trustworthy to compare against,
    // so carry the previous state forward untouched.
    if (!quote) {
      next[holding.id] = previous[holding.id]
      continue
    }

    const side = sideFor(holding, quote.price)
    if (side) next[holding.id] = side

    if (side && previous[holding.id] !== side) {
      breaches.push({
        holdingId: holding.id,
        symbol: holding.symbol,
        side,
        price: quote.price,
        threshold: (side === 'high' ? holding.alertHigh : holding.alertLow) as number,
        currency: quote.currency ?? 'USD',
      })
    }
  }

  return { breaches, next }
}

/** True when the holding has at least one threshold set. */
export function hasAlerts(holding: Holding): boolean {
  return holding.alertLow !== null || holding.alertHigh !== null
}

/** Where the price and each threshold sit along a drawn track, 0 to 1. */
export type BandGeometry = {
  price: number
  low: number | null
  high: number | null
}

/**
 * Lays out a holding's alert band as positions on a track, so a row can show
 * at a glance where the price sits between the bounds instead of asking
 * somebody to compare three numbers in their head.
 *
 * The track's ends are the outermost of the bounds and the price, padded, so
 * a price that has run past a threshold still paints inside the track with
 * the crossing visible rather than clamped invisibly to the edge. One-sided
 * bands work the same way: with only a floor, the safe region simply runs to
 * the right-hand edge.
 */
export function bandGeometry(
  price: number,
  low: number | null,
  high: number | null,
): BandGeometry | null {
  if (!Number.isFinite(price) || price <= 0) return null
  if (low === null && high === null) return null

  let start = Math.min(low ?? price, price)
  let end = Math.max(high ?? price, price)

  // A band with no width yet — a threshold set exactly at the price — still
  // needs a track to draw on.
  const pad = Math.max((end - start) * 0.12, price * 0.02)
  start -= pad
  end += pad
  if (end <= start) return null

  const at = (value: number) => (value - start) / (end - start)

  return {
    price: at(price),
    low: low === null ? null : at(low),
    high: high === null ? null : at(high),
  }
}
