import type { Holding, Quote } from '../types'

/**
 * Which currency a holding is priced in: whatever its quote says, and dollars
 * when it has no quote at all (a symbol priced by hand).
 */
export function currencyOf(holding: Holding, quotes: Record<string, Quote>): string {
  return quotes[holding.symbol]?.currency ?? 'USD'
}

/**
 * How many dollars one unit of a currency is worth right now, from the
 * exchange rates the Worker fetches on every run. Null when there is no rate
 * to trust — the caller leaves that holding out of a dollar total rather than
 * pretend shekels are dollars.
 */
export function usdPerUnit(currency: string, quotes: Record<string, Quote>): number | null {
  if (currency === 'USD') return 1

  // ILS=X is quoted as shekels per dollar, so it inverts.
  if (currency === 'ILS') {
    const rate = quotes['ILS=X']?.price
    return rate && rate > 0 ? 1 / rate : null
  }

  // EURUSD=X and GBPUSD=X are quoted as dollars per unit already.
  const direct = quotes[`${currency}USD=X`]?.price
  return direct && direct > 0 ? direct : null
}
