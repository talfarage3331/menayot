import { formatMoney } from '../lib/money'

const STEPS = [5, 10, 15]

type Props = {
  sign: '-' | '+'
  /** What the percentages are measured against. */
  price: number | null
  currency?: string
  onPick: (value: string) => void
}

/**
 * One tap instead of mental arithmetic. "Ten percent below where it is now"
 * is how a stop is actually thought about, and working that out on a phone
 * keypad is the step where someone gives up and leaves the field empty.
 *
 * Nothing renders without a price to measure against — a percentage of an
 * unknown number is not a shortcut, it is a guess.
 */
export function PercentButtons({ sign, price, currency = 'USD', onPick }: Props) {
  if (price === null) return null

  return (
    <div className="mt-1.5 flex gap-1.5">
      {STEPS.map((step) => {
        const factor = sign === '-' ? 1 - step / 100 : 1 + step / 100
        const target = Math.round(price * factor * 100) / 100

        return (
          <button
            key={step}
            type="button"
            onClick={() => onPick(String(target))}
            aria-label={`${sign === '-' ? 'פחות' : 'יותר'} ${step} אחוז, ${formatMoney(target, currency)}`}
            className="min-h-9 flex-1 rounded-lg bg-card text-xs font-semibold text-sub ring-1 ring-line hover:bg-paper"
          >
            <span dir="ltr" className="tabular-nums">{`${sign}${step}%`}</span>
          </button>
        )
      })}
    </div>
  )
}
