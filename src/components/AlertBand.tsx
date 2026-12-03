import type { AlertSide } from '../types'
import { bandGeometry } from '../lib/alerts'
import { formatMoney } from '../lib/money'

type Props = {
  price: number
  currency: string
  low: number | null
  high: number | null
  breached: AlertSide | undefined
  onEdit: () => void
}

/**
 * The alert band, drawn.
 *
 * Reading "140 … 180.25 … 200" and working out where you stand is three
 * numbers of arithmetic per row. A track with the price marked on it is the
 * same information at a glance, and tapping it goes straight to changing the
 * bounds — which is the thing people come back to the app to do.
 *
 * Laid out left to right with the floor on the left, like a chart, not
 * following the page's RTL flow: a number line running the other way gets
 * read backwards.
 */
export function AlertBand({ price, currency, low, high, breached, onEdit }: Props) {
  const band = bandGeometry(price, low, high)

  if (!band) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-line text-xs font-semibold text-body hover:bg-paper"
      >
        <span aria-hidden="true">🔔</span>
        הגדרת גבולות התראה
      </button>
    )
  }

  const safeStart = band.low ?? 0
  const safeEnd = band.high ?? 1

  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label="שינוי גבולות ההתראה"
      className="w-full border-t border-line px-4 py-3 hover:bg-paper"
    >
      <div dir="ltr" className="relative h-1.5 rounded-full bg-line-strong">
        <div
          className={`absolute inset-y-0 rounded-full ${breached ? 'bg-amber-300' : 'bg-up/30'}`}
          style={{ left: `${safeStart * 100}%`, width: `${(safeEnd - safeStart) * 100}%` }}
        />
        <span
          aria-hidden="true"
          className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${
            breached ? 'bg-amber-500' : 'bg-head'
          }`}
          style={{ left: `${band.price * 100}%` }}
        />
      </div>

      <div dir="ltr" className="mt-1.5 flex justify-between text-[11px] tabular-nums text-muted">
        <span>{low === null ? '\u2013' : formatMoney(low, currency)}</span>
        <span className={`font-semibold ${breached ? 'text-amber-700' : 'text-sub'}`}>
          {formatMoney(price, currency)}
        </span>
        <span>{high === null ? '\u2013' : formatMoney(high, currency)}</span>
      </div>
    </button>
  )
}
