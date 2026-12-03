import { useEffect, useState } from 'react'
import type { Holding } from '../types'
import { parseOptionalNumber, formatMoney } from '../lib/money'
import { PercentButtons } from './PercentButtons'

type Props = {
  holding: Holding
  /** The price the bounds are judged against, and what percentages use. */
  price: number
  currency: string
  onSave: (alertLow: number | null, alertHigh: number | null) => void
  onClose: () => void
}

/**
 * Changing the two bounds, and nothing else.
 *
 * This is what people open the app to do, and it used to take four taps
 * through the detail view and the full edit form, past quantity and purchase
 * price that were not changing. Here it is one tap from the row.
 */
export function AlertSheet({ holding, price, currency, onSave, onClose }: Props) {
  const [low, setLow] = useState(holding.alertLow === null ? '' : String(holding.alertLow))
  const [high, setHigh] = useState(holding.alertHigh === null ? '' : String(holding.alertHigh))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const lowValue = parseOptionalNumber(low)
    const highValue = parseOptionalNumber(high)

    if (lowValue !== null && highValue !== null && lowValue >= highValue) {
      return setError('הגבול התחתון צריך להיות נמוך מהעליון')
    }
    onSave(lowValue, highValue)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="סגירה"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <form
        onSubmit={submit}
        className="relative w-full max-w-md rounded-t-3xl bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] ring-1 ring-line sm:rounded-3xl"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line-strong sm:hidden" />

        <div className="mb-4 flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <p dir="ltr" className="text-right text-xl font-bold text-head">
              {holding.symbol}
            </p>
            <p dir="auto" className="truncate text-xs text-body">
              {holding.name}
            </p>
          </div>
          <p dir="ltr" className="shrink-0 text-xl font-bold text-head tabular-nums">
            {formatMoney(price, currency)}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block">
              <span className="mb-1.5 block text-sm text-body">גבול תחתון</span>
              <input
                dir="ltr"
                inputMode="decimal"
                autoFocus
                value={low}
                onChange={(event) => setLow(event.target.value)}
                placeholder="ללא"
                className={inputClass}
              />
            </label>
            <PercentButtons sign="-" price={price} currency={currency} onPick={setLow} />
          </div>

          <div>
            <label className="block">
              <span className="mb-1.5 block text-sm text-body">גבול עליון</span>
              <input
                dir="ltr"
                inputMode="decimal"
                value={high}
                onChange={(event) => setHigh(event.target.value)}
                placeholder="ללא"
                className={inputClass}
              />
            </label>
            <PercentButtons sign="+" price={price} currency={currency} onPick={setHigh} />
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-down">
            {error}
          </p>
        )}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              setLow('')
              setHigh('')
              setError(null)
            }}
            className="h-12 flex-1 rounded-xl bg-paper font-semibold text-sub ring-1 ring-line"
          >
            ניקוי
          </button>
          <button type="submit" className="h-12 flex-[2] rounded-xl bg-up font-bold text-white">
            שמירה
          </button>
        </div>
      </form>
    </div>
  )
}

const inputClass =
  'h-12 w-full rounded-xl bg-paper px-3.5 text-base text-head ring-1 ring-line outline-none placeholder:text-muted focus:ring-2 focus:ring-up'
