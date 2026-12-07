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

  // The provider's "XXX=X" is units of that currency per dollar — ILS=X
  // 3.29, JPY=X 160 — so one unit is worth its inverse in dollars. Every
  // currency follows that convention, which is what lets a Tokyo or a
  // Frankfurt holding join a dollar total.
  const perDollar = quotes[rateSymbol(currency)]?.price
  if (perDollar && perDollar > 0) return 1 / perDollar

  // EURUSD=X and GBPUSD=X are quoted the other way round, as dollars per unit.
  const direct = quotes[`${currency}USD=X`]?.price
  return direct && direct > 0 ? direct : null
}

/** The rate symbol a currency needs for conversion: "JPY" -> "JPY=X". */
export function rateSymbol(currency: string): string {
  return `${currency}=X`
}

/**
 * The exchange rates a portfolio needs: one for every currency it holds
 * other than dollars. Asked for alongside the holdings, so a rate is fetched
 * exactly when someone owns something priced in it.
 */
export function ratesFor(holdings: Holding[], quotes: Record<string, Quote>): string[] {
  const currencies = new Set(holdings.map((holding) => currencyOf(holding, quotes)))
  currencies.delete('USD')
  return [...currencies].sort().map(rateSymbol)
}
