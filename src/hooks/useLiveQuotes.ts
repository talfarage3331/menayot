import { useEffect, useMemo, useState } from 'react'
import type { Holding, Quote } from '../types'
import { fetchLiveQuotes } from '../lib/quotes'

/**
 * How often an open app refreshes its own holdings. The snapshot behind
 * everything else moves every two minutes; someone watching a position wants
 * better than that. This path costs the server no stored writes, and it runs
 * only while the app is on screen.
 */
const LIVE_MS = 30_000

/**
 * Near-live prices for what this device holds, while the app is visible.
 * Returns only those quotes and when they were fetched; the caller lays them
 * over the snapshot, so anything this misses still has a price.
 */
export function useLiveQuotes(holdings: Holding[], extra: string[] = []): {
  quotes: Record<string, Quote>
  at: string | null
} {
  const [state, setState] = useState<{ quotes: Record<string, Quote>; at: string | null }>({
    quotes: {},
    at: null,
  })

  // A stable key, so a price arriving does not restart the timer.
  const extraKey = extra.join(',')
  const key = useMemo(
    () =>
      [...new Set([...holdings.map((holding) => holding.symbol), ...extraKey.split(',')].filter(Boolean))]
        .sort()
        .join(','),
    [holdings, extraKey],
  )

  useEffect(() => {
    if (!key) return
    const symbols = key.split(',')
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const result = await fetchLiveQuotes(symbols)
          if (alive) setState(result)
        } catch {
          // The snapshot still has a price; the next tick tries again.
        }
      }
      if (alive) timer = setTimeout(tick, LIVE_MS)
    }

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      clearTimeout(timer)
      void tick()
    }

    void tick()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [key])

  return state
}
