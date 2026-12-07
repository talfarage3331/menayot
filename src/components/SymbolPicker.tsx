import type { InstrumentType, SymbolMatch } from '../lib/search'
import { formatMoney } from '../lib/money'

const TYPE_LABEL: Record<InstrumentType, string> = {
  stock: 'מניה',
  etf: 'קרן סל',
  fund: 'קרן',
  index: 'מדד',
  crypto: 'קריפטו',
  currency: 'מט\u05f4ח',
  future: 'חוזה',
}

type Props = {
  value: string
  onChange: (value: string) => void
  /** Chosen from the list: the ticker and the company name that goes with it. */
  onPick: (symbol: string, name: string) => void
  /** Computed by the form, which also needs to know whether a search is open. */
  matches: SymbolMatch[]
  /** The server is being asked for more. */
  loading?: boolean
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
export function SymbolPicker({ value, onChange, onPick, matches, loading = false, autoFocus }: Props) {
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-sm text-body">
          מניה
          <span className="text-muted">{' · '}חיפוש לפי שם או סימול</span>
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
          className="h-12 w-full rounded-xl bg-card px-3.5 text-base text-head ring-1 ring-line outline-none placeholder:text-muted focus:ring-2 focus:ring-up"
        />
      </label>

      {matches.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {matches.map((match) => (
            <li key={match.symbol}>
              <button
                type="button"
                onClick={() => onPick(match.symbol, match.name)}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-card px-3 py-2 text-start ring-1 ring-line hover:bg-paper"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span dir="ltr" className="text-sm font-bold text-head">
                      {match.symbol}
                    </span>
                    {match.type && (
                      <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] leading-none text-body ring-1 ring-line">
                        {TYPE_LABEL[match.type]}
                      </span>
                    )}
                    {match.exchange && (
                      <span dir="auto" className="truncate text-[11px] text-muted">
                        {match.exchange}
                      </span>
                    )}
                  </span>
                  <span dir="auto" className="mt-0.5 block truncate text-xs text-body">
                    {match.name}
                  </span>
                </span>
                {match.price !== null && (
                  <span dir="ltr" className="shrink-0 text-xs text-sub tabular-nums">
                    {formatMoney(match.price, match.currency ?? 'USD')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {loading && <p className="mt-2 text-xs text-muted">מחפש עוד…</p>}
    </div>
  )
}
