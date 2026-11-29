import type { SymbolMatch } from '../lib/search'
import { formatMoney } from '../lib/money'

type Props = {
  value: string
  onChange: (value: string) => void
  /** Chosen from the list: the ticker and the company name that goes with it. */
  onPick: (symbol: string, name: string) => void
  /** Computed by the form, which also needs to know whether a search is open. */
  matches: SymbolMatch[]
  autoFocus: boolean
}

/**
 * The symbol field, with search.
 *
 * Typing a company name used to get you nowhere — the field wanted a ticker
 * and you had to know it. Now the same box matches either, against the names
 * the price feed already carries, and a tap fills in both.
 *
 * The suggestions sit in the form's flow rather than in a floating layer: the
 * sheet already scrolls, and a dropdown over a scrolling sheet on a phone is
 * a fight nobody wins.
 */
export function SymbolPicker({ value, onChange, onPick, matches, autoFocus }: Props) {
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-sm text-slate-400">
          מניה
          <span className="text-slate-600">{' · '}חיפוש לפי שם או סימול</span>
        </span>
        <input
          dir="auto"
          autoFocus={autoFocus}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="AAPL"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="h-12 w-full rounded-xl bg-ink-800 px-3.5 text-base text-slate-100 ring-1 ring-ink-700 outline-none placeholder:text-slate-600 focus:ring-2 focus:ring-up"
        />
      </label>

      {matches.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {matches.map((match) => (
            <li key={match.symbol}>
              <button
                type="button"
                onClick={() => onPick(match.symbol, match.name)}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl bg-ink-800 px-3 py-2 text-start ring-1 ring-ink-700 hover:bg-ink-700"
              >
                <span
                  dir="ltr"
                  className="w-16 shrink-0 text-sm font-bold text-slate-100 tabular-nums"
                >
                  {match.symbol}
                </span>
                <span dir="auto" className="min-w-0 flex-1 truncate text-xs text-slate-400">
                  {match.name}
                </span>
                <span dir="ltr" className="shrink-0 text-xs text-slate-300 tabular-nums">
                  {formatMoney(match.price)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
