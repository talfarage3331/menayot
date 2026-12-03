import type { Holding, Quote } from '../types'
import { priceFor } from './quotes'
import { currencyOf, usdPerUnit } from './currency'

/**
 * A holding with its derived figures, in the holding's own currency — a Tel
 * Aviv share in shekels. Pure data, no formatting.
 */
export type HoldingStats = {
  currency: string
  /** Dollars per unit of that currency now; null when there is no rate. */
  usdRate: number | null
  /** The price used for valuation: live if available, else manual, else cost. */
  price: number
  /** What the position cost to buy. */
  cost: number
  /** What it is worth now. */
  value: number
  /** value - cost. Negative means a loss. */
  profit: number
  /** profit / cost, as a ratio. 0 when cost is 0. */
  profitRatio: number
}

/** A holding singled out by how it has performed. */
export type Standout = { holding: Holding; profitRatio: number }

/**
 * The whole portfolio, in dollars. Holdings in another currency are converted
 * at today's rate; one with no rate to convert at is left out and counted,
 * because adding shekels to dollars as if they were the same is worse than a
 * total that says it is missing something.
 */
export type PortfolioStats = {
  /** Holdings that could not be converted and are not in the totals. */
  excluded: number
  cost: number
  value: number
  profit: number
  profitRatio: number
  /** Today's change in value, summed over holdings the feed covers. */
  dayChange: number
  dayChangeRatio: number
  /** Holdings sorted by value, largest first, each with its share of the total. */
  allocation: Array<{ holding: Holding; value: number; share: number }>
  /** Strongest and weakest position by return. Null with fewer than two. */
  best: Standout | null
  worst: Standout | null
}

export function statsForHolding(
  holding: Holding,
  quotes: Record<string, Quote>,
): HoldingStats {
  const price = priceFor(holding, quotes)
  const cost = holding.quantity * holding.buyPrice
  const value = holding.quantity * price
  const profit = value - cost
  const currency = currencyOf(holding, quotes)

  return {
    currency,
    usdRate: usdPerUnit(currency, quotes),
    price,
    cost,
    value,
    profit,
    profitRatio: cost === 0 ? 0 : profit / cost,
  }
}

export function statsForPortfolio(
  holdings: Holding[],
  quotes: Record<string, Quote>,
): PortfolioStats {
  let cost = 0
  let value = 0
  let dayChange = 0
  let previousValue = 0
  let excluded = 0
  const usdValues = new Map<string, number>()

  for (const holding of holdings) {
    const stats = statsForHolding(holding, quotes)
    if (stats.usdRate === null) {
      if (holding.quantity > 0) excluded += 1
      continue
    }
    const rate = stats.usdRate
    cost += stats.cost * rate
    value += stats.value * rate
    usdValues.set(holding.id, stats.value * rate)

    const quote = quotes[holding.symbol]
    if (quote && typeof quote.previousClose === 'number') {
      const yesterday = holding.quantity * quote.previousClose * rate
      dayChange += stats.value * rate - yesterday
      previousValue += yesterday
    }
  }

  const allocation = holdings
    .filter((holding) => usdValues.has(holding.id))
    .map((holding) => {
      const holdingValue = usdValues.get(holding.id) as number
      return {
        holding,
        value: holdingValue,
        share: value === 0 ? 0 : holdingValue / value,
      }
    })
    .sort((a, b) => b.value - a.value)

  // Watch-only entries own nothing, so their return is meaningless here, and
  // a single position is not a ranking worth showing.
  const ranked = holdings
    .filter((holding) => holding.quantity > 0 && holding.buyPrice > 0)
    .map((holding) => ({
      holding,
      profitRatio: statsForHolding(holding, quotes).profitRatio,
    }))
    .sort((a, b) => b.profitRatio - a.profitRatio)

  return {
    excluded,
    cost,
    value,
    profit: value - cost,
    profitRatio: cost === 0 ? 0 : (value - cost) / cost,
    dayChange,
    dayChangeRatio: previousValue === 0 ? 0 : dayChange / previousValue,
    allocation,
    best: ranked.length >= 2 ? ranked[0] : null,
    worst: ranked.length >= 2 ? ranked[ranked.length - 1] : null,
  }
}
