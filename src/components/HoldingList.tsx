import type { EarningsEntry, Holding, Quote } from '../types'
import { statsForHolding } from '../lib/portfolio'
import { HoldingRow } from './HoldingRow'

type Props = {
  title: string
  /** Shown beside the heading, so the count needs no column of its own. */
  showCount?: boolean
  holdings: Holding[]
  quotes: Record<string, Quote>
  earnings: Record<string, EarningsEntry>
  onSelect: (holding: Holding) => void
  onEditAlerts: (holding: Holding) => void
}

/**
 * A list of positions, largest first. Used for both the owned holdings and
 * the watch-only entries, which differ only in their heading.
 */
export function HoldingList({
  title,
  showCount = false,
  holdings,
  quotes,
  earnings,
  onSelect,
  onEditAlerts,
}: Props) {
  if (holdings.length === 0) return null

  const sorted = [...holdings].sort(
    (a, b) => statsForHolding(b, quotes).value - statsForHolding(a, quotes).value,
  )

  return (
    <section>
      <h2 className="mb-3 flex items-baseline gap-2 text-sm font-semibold text-body">
        {title}
        {showCount && (
          <span dir="ltr" className="tabular-nums text-muted">
            {holdings.length}
          </span>
        )}
      </h2>
      <ul className="flex flex-col gap-2.5">
        {sorted.map((holding) => (
          <HoldingRow
            key={holding.id}
            holding={holding}
            quotes={quotes}
            earnings={earnings[holding.symbol]}
            onSelect={onSelect}
            onEditAlerts={onEditAlerts}
          />
        ))}
      </ul>
    </section>
  )
}
