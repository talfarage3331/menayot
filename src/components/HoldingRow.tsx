import type { EarningsEntry, Holding, Quote } from '../types'
import { statsForHolding } from '../lib/portfolio'
import { isLive } from '../lib/quotes'
import { sideFor } from '../lib/alerts'
import { formatMoney, formatNumber, formatPriceAge, formatSignedPercent } from '../lib/money'
import { daysUntil } from '../lib/earnings'
import { AlertBand } from './AlertBand'

type Props = {
  holding: Holding
  quotes: Record<string, Quote>
  earnings: EarningsEntry | undefined
  onSelect: (holding: Holding) => void
  onEditAlerts: (holding: Holding) => void
}

/** A report this close is worth flagging on the row itself. */
const IMMINENT_DAYS = 7

/**
 * One position. The top half opens the full detail; the band underneath
 * shows where the price sits between the alert bounds and opens the quick
 * editor for them, which is the thing people come back to change.
 */
export function HoldingRow({ holding, quotes, earnings, onSelect, onEditAlerts }: Props) {
  const quote = quotes[holding.symbol]
  const stats = statsForHolding(holding, quotes)
  const live = isLive(holding, quotes)
  const breachedSide = sideFor(holding, stats.price)
  const isWatchOnly = holding.quantity === 0

  const dayChange =
    quote && typeof quote.previousClose === 'number' && quote.previousClose > 0
      ? (quote.price - quote.previousClose) / quote.previousClose
      : null

  // When the price on screen is not current, say from when it is.
  const age = formatPriceAge(quote?.at)

  const earningsDays = earnings ? daysUntil(earnings.date) : Number.NaN
  const earningsSoon =
    Number.isFinite(earningsDays) && earningsDays >= 0 && earningsDays <= IMMINENT_DAYS

  return (
    <li
      className={`overflow-hidden rounded-2xl bg-card ring-1 ${
        breachedSide ? 'ring-amber-400' : 'ring-line'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(holding)}
        className="flex w-full items-center justify-between gap-3 p-4 text-right hover:bg-paper"
      >
        <div className="min-w-0">
          <p className="flex items-center gap-1.5">
            <span dir="ltr" className="text-base font-bold text-head">
              {holding.symbol}
            </span>
            {earningsSoon && (
              <span aria-label="דוח כספי קרוב" title="דוח כספי קרוב" className="text-body">
                📅
              </span>
            )}
          </p>

          <p dir="auto" className="truncate text-sm text-body">
            {holding.name || 'ללא שם'}
          </p>

          <p dir="ltr" className="mt-1 text-right text-xs text-muted tabular-nums">
            {isWatchOnly
              ? formatMoney(stats.price, stats.currency)
              : `${formatNumber(holding.quantity)} × ${formatMoney(stats.price, stats.currency)}`}
          </p>

          {!live && <p className="mt-1 text-xs text-muted">מחיר ידני</p>}
          {live && age && (
            <p className="mt-0.5 text-[11px] text-muted">
              נכון ל־<span dir="ltr">{age}</span>
            </p>
          )}
        </div>

        <div className="shrink-0 text-left">
          {isWatchOnly ? (
            // Nothing is owned, so a value and a return would both be zero and
            // tell the user nothing. The day's move is the useful number.
            dayChange !== null && (
              <p dir="ltr" className={`text-base font-semibold tabular-nums ${tone(dayChange)}`}>
                {formatSignedPercent(dayChange)}
              </p>
            )
          ) : (
            <>
              <p dir="ltr" className="text-base font-semibold text-head tabular-nums">
                {formatMoney(stats.value, stats.currency)}
              </p>
              <p dir="ltr" className={`text-sm font-semibold tabular-nums ${tone(stats.profit)}`}>
                {formatSignedPercent(stats.profitRatio)}
              </p>
              {dayChange !== null && (
                <p dir="ltr" className={`text-xs tabular-nums ${tone(dayChange)}`}>
                  {formatSignedPercent(dayChange)} היום
                </p>
              )}
            </>
          )}
        </div>
      </button>

      <AlertBand
        price={stats.price}
        currency={stats.currency}
        low={holding.alertLow}
        high={holding.alertHigh}
        breached={breachedSide}
        onEdit={() => onEditAlerts(holding)}
      />
    </li>
  )
}

function tone(amount: number): string {
  if (amount > 0) return 'text-up'
  if (amount < 0) return 'text-down'
  return 'text-body'
}
