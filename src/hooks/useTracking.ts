import { useEffect, useRef } from 'react'
import type { Holding, Quote } from '../types'
import { followSymbols } from '../lib/track'

/**
 * Keeps the server fetching everything this device holds.
 *
 * Once the first feed has arrived, every held symbol is reported in a single
 * request. That does two things: it puts them on the list the server fetches
 * every run, so this phone's prices are as fresh as anyone's; and anything the
 * feed was missing — a fund outside the catalogue, a Tel Aviv share, a symbol
 * restored from a backup — comes back with a price straight away.
 *
 * A symbol is reported once per session. One the provider does not know is
 * not asked about again; one that failed for want of a connection is retried
 * the next time the holdings change.
 */
export function useTracking(
  holdings: Holding[],
  quotes: Record<string, Quote>,
  onTracked: () => void,
  /** Also reported: the exchange rates the holdings need for a dollar total. */
  extra: string[] = [],
): void {
  const reported = useRef(new Set<string>())
  const pending = useRef(false)
  const ready = Object.keys(quotes).length > 0
  // Compared by content: the caller builds a new array every render.
  const extraKey = extra.join(',')

  useEffect(() => {
    if (!ready || pending.current) return

    const fresh = [...new Set([...holdings.map((holding) => holding.symbol), ...extraKey.split(',')])].filter(
      (symbol) => symbol && !reported.current.has(symbol),
    )
    if (fresh.length === 0) return

    pending.current = true
    for (const symbol of fresh) reported.current.add(symbol)

    void (async () => {
      const result = await followSymbols(fresh)
      pending.current = false
      if (result === null) {
        for (const symbol of fresh) reported.current.delete(symbol)
        return
      }
      if (Object.keys(result.quotes).length > 0) onTracked()
    })()
    // Depends on whether quotes have arrived, not on every price change:
    // a refresh every two minutes must not re-run this.
  }, [holdings, ready, onTracked, extraKey])
}
