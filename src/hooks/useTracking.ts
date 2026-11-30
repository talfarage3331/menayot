import { useEffect, useRef } from 'react'
import type { Holding, Quote } from '../types'
import { requestTracking } from '../lib/track'

/**
 * Makes sure everything in the portfolio has a live price.
 *
 * A holding whose symbol is missing from the feed is either something outside
 * the catalogue or something that was typed by hand. Either way the server
 * can be asked about it, and if the provider knows it, it is followed from
 * then on. Asking also refreshes the server's record of interest, so a symbol
 * somebody still holds never ages out of the list.
 *
 * Each symbol is asked about once per session; a symbol the provider does not
 * know stays priced by hand and is not asked about again.
 */
export function useTracking(
  holdings: Holding[],
  quotes: Record<string, Quote>,
  onTracked: () => void,
): void {
  const asked = useRef(new Set<string>())
  const pending = useRef(false)

  useEffect(() => {
    // Nothing to compare against until the first feed has arrived.
    if (Object.keys(quotes).length === 0 || pending.current) return

    const missing = holdings
      .map((holding) => holding.symbol)
      .filter((symbol) => symbol && !quotes[symbol] && !asked.current.has(symbol))

    if (missing.length === 0) return

    pending.current = true
    void (async () => {
      let found = false
      for (const symbol of missing) {
        asked.current.add(symbol)
        const result = await requestTracking(symbol)
        if (result.ok) found = true
        // A symbol the server has never heard of should not be retried; one
        // that failed for want of a connection can be, next session.
        else if (result.reason === 'offline') asked.current.delete(symbol)
      }
      pending.current = false
      if (found) onTracked()
    })()
  }, [holdings, quotes, onTracked])
}
