import type { Quote } from '../types'
import { displayName, hebrewAliases, translateQuery } from './names'

export type InstrumentType = 'stock' | 'etf' | 'fund' | 'index' | 'crypto' | 'currency' | 'future'

export type SymbolMatch = {
  symbol: string
  name: string
  /** Null for an instrument found by name whose price is not loaded yet. */
  price: number | null
  currency: string | null
  type: InstrumentType | null
  /** Where it trades — "Tokyo", "XETRA" — so Toyota in Tokyo and its New York listing can be told apart. */
  exchange: string | null
}

/** Something findable but not priced yet: a fund from the directory, or a hit from the server. */
export type DirectoryEntry = {
  symbol: string
  name: string
  type?: InstrumentType | null
  exchange?: string | null
}

const LIMIT = 8

/** Israeli fund tickers: KSM-F80.TA, TCH-F25.TA, MORE-S3.TA. */
const ISRAELI_FUND = /^[A-Z]+-(F|FK|S)\d+\.TA$/

/** What kind of instrument a symbol is, where its shape says so. */
export function typeOf(symbol: string): InstrumentType | null {
  if (ISRAELI_FUND.test(symbol)) return 'etf'
  if (symbol.startsWith('^')) return 'index'
  if (symbol.endsWith('-USD')) return 'crypto'
  if (symbol.endsWith('=X')) return 'currency'
  if (symbol.endsWith('=F')) return 'future'
  return null
}

/** "TA-35", "TA 35" and "ta35" should all be the same to the person typing. */
function loosen(text: string): string {
  return text.toLowerCase().replace(/[-_/(),.]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Finds instruments by ticker or name — in English or Hebrew — across what
 * the feed prices and the directory of everything else findable.
 *
 * Every word of the query has to appear, so "קסם נאסדק" finds the KSM
 * NASDAQ 100 funds and not every KSM fund. Ranked by how direct the match is:
 * the exact ticker, a ticker that starts with the query, a name that starts
 * with the first word, a name with a word that starts with it, then any name
 * containing all the words. Ties go to Tel Aviv and US listings, then the
 * shorter name, then whatever already has a price — which is incidental, so
 * it comes last — then alphabetical order so the list does not jump around
 * as a letter is typed.
 */
export function searchSymbols(
  query: string,
  quotes: Record<string, Quote>,
  directory: DirectoryEntry[] = [],
  limit = LIMIT,
): SymbolMatch[] {
  const raw = query.trim().toLowerCase()
  if (raw.length < 1) return []
  const words = loosen(translateQuery(query)).split(' ').filter(Boolean)
  if (words.length === 0) return []

  const scored: { match: SymbolMatch; rank: number; priced: boolean }[] = []
  const consider = (symbol: string, feedName: string, match: SymbolMatch) => {
    const ticker = symbol.toLowerCase()
    const bare = ticker.endsWith('.ta') ? ticker.slice(0, -3) : ticker
    const haystack = loosen(`${symbol} ${feedName} ${match.name} ${hebrewAliases(symbol)}`)
    const name = loosen(`${match.name} ${hebrewAliases(symbol)}`)

    const rank =
      ticker === raw || bare === raw ? 0
      : ticker.startsWith(raw) ? 1
      : !words.every((word) => haystack.includes(word)) ? -1
      : name.startsWith(words[0]) ? 2
      : name.includes(` ${words[0]}`) ? 3
      : 4
    if (rank < 0) return
    scored.push({ match, rank, priced: match.price !== null })
  }

  const seen = new Set<string>()
  for (const [symbol, quote] of Object.entries(quotes)) {
    seen.add(symbol)
    consider(symbol, quote.name ?? '', {
      symbol,
      name: displayName(symbol, quote.name ?? ''),
      price: quote.price,
      currency: quote.currency ?? 'USD',
      type: typeOf(symbol),
      exchange: quote.exchange ?? null,
    })
  }
  for (const entry of directory) {
    if (seen.has(entry.symbol)) continue
    seen.add(entry.symbol)
    consider(entry.symbol, entry.name, {
      symbol: entry.symbol,
      name: displayName(entry.symbol, entry.name),
      price: null,
      currency: null,
      type: entry.type ?? typeOf(entry.symbol),
      exchange: entry.exchange ?? (entry.symbol.endsWith('.TA') ? 'Tel Aviv' : null),
    })
  }

  const place = (symbol: string) =>
    symbol.endsWith('.TA') ? 0 : !symbol.includes('.') && !symbol.includes('=') ? 1 : 2

  // Among equally good matches the plainest name wins: "KSM ETF (4D) NASDAQ
  // 100" is what someone typing "קסם נאסדק" means, not the x3 leveraged or
  // short fund whose name says the same and then a good deal more.
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      place(a.match.symbol) - place(b.match.symbol) ||
      a.match.name.length - b.match.name.length ||
      Number(b.priced) - Number(a.priced) ||
      a.match.symbol.localeCompare(b.match.symbol),
  )

  return scored.slice(0, limit).map((entry) => entry.match)
}
