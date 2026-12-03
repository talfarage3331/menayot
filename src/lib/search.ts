import type { Quote } from '../types'
import { displayName, hebrewAliases } from './names'

export type SymbolMatch = {
  symbol: string
  name: string
  price: number
  currency: string
}

const LIMIT = 6

/**
 * Finds tracked symbols by ticker or company name, so nobody has to know
 * that Nvidia trades as NVDA.
 *
 * Ranked by how direct the match is: the exact ticker first, then a ticker
 * that starts with the query, then a company whose name starts with it, then
 * a name that merely contains it. Ties keep alphabetical order so the list
 * does not jump around as a letter is typed.
 */
export function searchSymbols(
  query: string,
  quotes: Record<string, Quote>,
  limit = LIMIT,
): SymbolMatch[] {
  const needle = query.trim().toLowerCase()
  if (needle.length < 1) return []

  const scored: { match: SymbolMatch; rank: number }[] = []

  for (const [symbol, quote] of Object.entries(quotes)) {
    const ticker = symbol.toLowerCase()
    // The feed's English name plus any Hebrew one, so "לאומי" and "leumi"
    // both find LUMI.TA, and a Tel Aviv ticker without its suffix still
    // ranks as a ticker match.
    const name = `${quote.name ?? ''} ${hebrewAliases(symbol)}`.toLowerCase()
    const bare = ticker.endsWith('.ta') ? ticker.slice(0, -3) : ticker

    const rank =
      ticker === needle || bare === needle ? 0
      : ticker.startsWith(needle) ? 1
      : name.startsWith(needle) || name.includes(` ${needle}`) ? 2
      : ticker.includes(needle) ? 3
      : name.includes(needle) ? 4
      : -1

    if (rank < 0) continue
    scored.push({
      match: {
        symbol,
        name: displayName(symbol, quote.name ?? ''),
        price: quote.price,
        currency: quote.currency ?? 'USD',
      },
      rank,
    })
  }

  scored.sort((a, b) => a.rank - b.rank || a.match.symbol.localeCompare(b.match.symbol))

  return scored.slice(0, limit).map((entry) => entry.match)
}
