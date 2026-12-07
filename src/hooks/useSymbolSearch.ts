import { useEffect, useMemo, useState } from 'react'
import type { Quote } from '../types'
import { searchSymbols, type DirectoryEntry, type SymbolMatch } from '../lib/search'
import { searchServer } from '../lib/track'

/** Below this many local matches, the server is asked too. */
const ENOUGH = 5
const DEBOUNCE_MS = 350

let fundDirectory: Promise<DirectoryEntry[]> | null = null

/**
 * The 490 Tel Aviv funds, loaded the first time anyone searches rather than
 * with the app: most visits never open the add form, and the list is the
 * largest thing the app ships.
 */
function loadFunds(): Promise<DirectoryEntry[]> {
  fundDirectory ??= import('../data/il-funds.json').then((module) =>
    Object.entries(module.default as Record<string, string>).map(([symbol, name]) => ({
      symbol,
      name,
      type: 'etf' as const,
    })),
  )
  return fundDirectory
}

/**
 * Search as someone types: what the feed prices and the Tel Aviv fund
 * directory, at once; and when that finds little, the provider's own symbol
 * directory through the server — every exchange, every fund, every index.
 */
export function useSymbolSearch(
  query: string,
  quotes: Record<string, Quote>,
  enabled: boolean,
): { matches: SymbolMatch[]; loading: boolean } {
  const [funds, setFunds] = useState<DirectoryEntry[]>([])
  const [remote, setRemote] = useState<{ query: string; hits: DirectoryEntry[] }>({ query: '', hits: [] })
  const [loading, setLoading] = useState(false)
  const trimmed = query.trim()

  useEffect(() => {
    if (!enabled || !trimmed || funds.length > 0) return
    let alive = true
    void loadFunds().then((entries) => {
      if (alive) setFunds(entries)
    })
    return () => {
      alive = false
    }
  }, [enabled, trimmed, funds.length])

  const local = useMemo(
    () => (enabled ? searchSymbols(trimmed, quotes, funds) : []),
    [enabled, trimmed, quotes, funds],
  )

  const wantRemote = enabled && trimmed.length >= 2 && local.length < ENOUGH

  useEffect(() => {
    if (!wantRemote || remote.query === trimmed) return
    let alive = true
    const timer = setTimeout(() => {
      setLoading(true)
      void searchServer(trimmed).then((hits) => {
        if (!alive) return
        setRemote({ query: trimmed, hits })
        setLoading(false)
      })
    }, DEBOUNCE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [wantRemote, trimmed, remote.query])

  const matches = useMemo(() => {
    if (!enabled) return []
    if (remote.query !== trimmed || remote.hits.length === 0) return local
    return mergeKeepingOrder(local, remote.hits)
  }, [enabled, local, remote, trimmed])

  return { matches, loading: loading && wantRemote }
}

/**
 * The server already ranked its hits, and they matched the query on the
 * provider's side — possibly through words this app does not know — so they
 * are appended as they came rather than filtered again here.
 */
function mergeKeepingOrder(local: SymbolMatch[], hits: DirectoryEntry[]): SymbolMatch[] {
  const seen = new Set(local.map((match) => match.symbol))
  const extra: SymbolMatch[] = hits
    .filter((hit) => !seen.has(hit.symbol))
    .map((hit) => ({
      symbol: hit.symbol,
      name: hit.name,
      price: null,
      currency: null,
      type: hit.type ?? null,
      exchange: hit.exchange ?? null,
    }))
  return [...local, ...extra].slice(0, 10)
}
