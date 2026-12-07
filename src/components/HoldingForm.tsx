import { useEffect, useState } from 'react'
import type { Holding, HoldingDraft, Quote } from '../types'
import { parseNumber, parseOptionalNumber, formatMoney, currencySymbol } from '../lib/money'
import { SymbolPicker } from './SymbolPicker'
import { useSymbolSearch } from '../hooks/useSymbolSearch'
import { PercentButtons } from './PercentButtons'
import { requestTracking } from '../lib/track'
import { displayName } from '../lib/names'

type Props = {
  /** The holding being edited, or null when adding a new one. */
  holding: Holding | null
  quotes: Record<string, Quote>
  /** Called once a new symbol is being followed, so the feed is re-read. */
  onTracked: () => void
  onSave: (draft: HoldingDraft) => void
  onDelete: (() => void) | null
  onClose: () => void
}

/** Owning the stock, or only watching it for alerts. */
type Mode = 'own' | 'watch'

type Fields = {
  symbol: string
  name: string
  quantity: string
  buyPrice: string
  manualPrice: string
  alertLow: string
  alertHigh: string
}

const BLANK: Fields = {
  symbol: '',
  name: '',
  quantity: '',
  buyPrice: '',
  manualPrice: '',
  alertLow: '',
  alertHigh: '',
}

function fieldsFor(holding: Holding | null): Fields {
  if (!holding) return BLANK
  return {
    symbol: holding.symbol,
    name: holding.name,
    quantity: holding.quantity === 0 ? '' : String(holding.quantity),
    buyPrice: holding.buyPrice === 0 ? '' : String(holding.buyPrice),
    manualPrice: holding.manualPrice === null ? '' : String(holding.manualPrice),
    alertLow: holding.alertLow === null ? '' : String(holding.alertLow),
    alertHigh: holding.alertHigh === null ? '' : String(holding.alertHigh),
  }
}

/** Bottom sheet for adding or editing a position and its price alerts. */
export function HoldingForm({ holding, quotes, onTracked, onSave, onDelete, onClose }: Props) {
  // App gives this component a key per position, so a fresh sheet always
  // mounts fresh and these initializers are the only reset needed.
  const [fields, setFields] = useState<Fields>(() => fieldsFor(holding))
  const [mode, setMode] = useState<Mode>(() =>
    holding && holding.quantity === 0 ? 'watch' : 'own',
  )
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  // A symbol the feed does not carry yet, once the server has accepted it.
  const [tracked, setTracked] = useState<Record<string, Quote>>({})
  const [checking, setChecking] = useState(false)
  const [trackNote, setTrackNote] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const set = (key: keyof Fields) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setFields((current) => ({ ...current, [key]: event.target.value }))
  }

  // Looked up live so the sheet can tell the user whether this symbol is
  // tracked automatically, and hide the manual price field when it is.
  const typedSymbol = fields.symbol.trim().toUpperCase()
  const quote = quotes[typedSymbol] ?? tracked[typedSymbol]

  /**
   * The catalogue cannot list everything, so an unknown symbol is a question
   * for the server rather than a dead end: it checks with the quote provider
   * and starts following anything real. A typo comes back as unknown.
   */
  const check = async (symbol: string = typedSymbol) => {
    setChecking(true)
    setTrackNote(null)
    const result = await requestTracking(symbol)
    setChecking(false)

    if (!result.ok) {
      setTrackNote(
        result.reason === 'unknown'
          ? 'לא נמצא סימול כזה. בדוק את האותיות.'
          : result.reason === 'shape'
            ? 'הסימול מכיל תווים שלא קיימים בסימולים.'
            : 'אין כרגע חיבור לשרת. נסה שוב בעוד רגע.',
      )
      return
    }

    if (result.quote) setTracked((current) => ({ ...current, [symbol]: result.quote as Quote }))
    setTrackNote(null)
    onTracked()
  }

  // What the percentages are measured against: the live price when there is
  // one, otherwise whatever price the user typed in by hand.
  // A Tel Aviv share is bought, priced and alerted in shekels; everything
  // in this form speaks the instrument's own currency.
  const currency = quote?.currency ?? 'USD'
  const shownName = quote ? displayName(typedSymbol, quote.name) : ''
  const unit = currencySymbol(currency)

  const manual = parseOptionalNumber(fields.manualPrice)
  const currentPrice = quote?.price ?? (manual !== null && manual > 0 ? manual : null)

  // Once the box holds a priced ticker there is nothing left to choose.
  const { matches, loading: searchingMore } = useSymbolSearch(fields.symbol, quotes, !quote && !checking)
  // Mid-search, "this symbol is not tracked" is not news, it is noise: the
  // user has not finished choosing yet. Everything that reacts to an unknown
  // symbol waits until the suggestions are gone.
  const searching = matches.length > 0

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()

    const symbol = typedSymbol
    const quantity = mode === 'watch' ? 0 : parseNumber(fields.quantity)
    const buyPrice = mode === 'watch' ? 0 : parseNumber(fields.buyPrice)
    const manualPrice = parseOptionalNumber(fields.manualPrice)
    const alertLow = parseOptionalNumber(fields.alertLow)
    const alertHigh = parseOptionalNumber(fields.alertHigh)

    if (!symbol) return setError('בחר מניה')
    if (mode === 'own' && quantity <= 0) {
      return setError('הכמות צריכה להיות גדולה מאפס, או עבור למעקב בלבד')
    }
    if (buyPrice < 0) return setError('מחיר הקנייה לא יכול להיות שלילי')
    if (alertLow !== null && alertHigh !== null && alertLow >= alertHigh) {
      return setError('הגבול התחתון צריך להיות נמוך מהגבול העליון')
    }
    if (mode === 'watch' && alertLow === null && alertHigh === null && !quote) {
      return setError('הגדר לפחות גבול אחד, אחרת אין על מה להתריע')
    }

    onSave({
      symbol,
      name: fields.name.trim() || shownName,
      quantity,
      buyPrice,
      manualPrice,
      alertLow,
      alertHigh,
    })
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
        onSubmit={handleSubmit}
        className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] ring-1 ring-line sm:rounded-3xl"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line-strong sm:hidden" />

        <h2 className="mb-4 text-lg font-bold text-head">
          {holding ? 'עריכת מניה' : 'הוספת מניה'}
        </h2>

        <div
          role="group"
          aria-label="סוג הרשומה"
          className="mb-4 flex rounded-xl bg-card p-1 ring-1 ring-line"
        >
          <ModeButton
            active={mode === 'own'}
            onClick={() => setMode('own')}
            label="אחזקה"
            hint="קניתי אותה"
          />
          <ModeButton
            active={mode === 'watch'}
            onClick={() => setMode('watch')}
            label="מעקב בלבד"
            hint="רק התראות"
          />
        </div>

        <div className="flex flex-col gap-3">
          <SymbolPicker
            value={fields.symbol}
            onChange={(value) => setFields((current) => ({ ...current, symbol: value }))}
            onPick={(symbol, name) => {
              setFields((current) => ({ ...current, symbol, name: current.name || name }))
              // A fund found by name has no price yet: fetch it now, rather
              // than leave someone to find the button that would.
              if (!quotes[symbol] && !tracked[symbol]) void check(symbol)
            }}
            matches={matches}
            loading={searchingMore}
            autoFocus={!holding}
          />

          {typedSymbol &&
            !searching &&
            (quote ? (
              <p className="-mt-1 text-xs text-up">
                במעקב אוטומטי · <span dir="auto">{shownName}</span> · כעת{' '}
                <span dir="ltr" className="tabular-nums">
                  {formatMoney(quote.price, currency)}
                </span>
              </p>
            ) : (
              <div className="-mt-1">
                <p className="text-xs text-muted">
                  {trackNote ?? 'הסימול לא ברשימה. אפשר לבדוק אותו מול הספק.'}
                </p>
                <button
                  type="button"
                  onClick={() => void check()}
                  disabled={checking}
                  className="mt-2 h-11 rounded-lg bg-card px-4 text-sm font-semibold text-sub ring-1 ring-line hover:bg-paper disabled:opacity-60"
                >
                  {checking ? 'בודק' : 'חפש ועקוב'}
                </button>
              </div>
            ))}

          <Field label="שם החברה" hint="לא חובה">
            <input
              dir="auto"
              value={fields.name}
              onChange={set('name')}
              placeholder={shownName || 'Apple Inc.'}
              className={inputClass}
            />
          </Field>

          {mode === 'own' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="כמות">
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={fields.quantity}
                  onChange={set('quantity')}
                  placeholder="10"
                  className={inputClass}
                />
              </Field>

              <Field label={`מחיר קנייה (${unit})`}>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={fields.buyPrice}
                  onChange={set('buyPrice')}
                  placeholder="150"
                  className={inputClass}
                />
              </Field>
            </div>
          )}

          {!quote && !searching && (
            <Field label={`מחיר נוכחי (${unit})`} hint="כי הסימול לא במעקב">
              <input
                dir="ltr"
                inputMode="decimal"
                value={fields.manualPrice}
                onChange={set('manualPrice')}
                placeholder="175"
                className={inputClass}
              />
            </Field>
          )}

          <fieldset className="mt-1 rounded-xl border border-line p-3">
            <legend className="px-1.5 text-sm font-semibold text-sub">
              התראות מחיר
            </legend>
            <p className="mb-3 text-xs leading-relaxed text-muted">
              התראה כשהמחיר חוצה גבול. אפשר למלא רק אחד.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Field label={`גבול תחתון (${unit})`}>
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={fields.alertLow}
                    onChange={set('alertLow')}
                    placeholder="140"
                    className={inputClass}
                  />
                </Field>
                <PercentButtons
                  sign="-"
                  price={currentPrice}
                  currency={currency}
                  onPick={(value) => setFields((current) => ({ ...current, alertLow: value }))}
                />
              </div>

              <div>
                <Field label={`גבול עליון (${unit})`}>
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={fields.alertHigh}
                    onChange={set('alertHigh')}
                    placeholder="200"
                    className={inputClass}
                  />
                </Field>
                <PercentButtons
                  sign="+"
                  price={currentPrice}
                  currency={currency}
                  onPick={(value) => setFields((current) => ({ ...current, alertHigh: value }))}
                />
              </div>
            </div>
          </fieldset>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-down">
            {error}
          </p>
        )}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-12 flex-1 rounded-xl bg-card font-semibold text-sub ring-1 ring-line"
          >
            ביטול
          </button>
          <button type="submit" className="h-12 flex-[2] rounded-xl bg-up font-bold text-white">
            שמירה
          </button>
        </div>

        {onDelete && (
          <button
            type="button"
            onClick={() => (confirmingDelete ? onDelete() : setConfirmingDelete(true))}
            className="mt-3 h-11 w-full rounded-xl text-sm font-semibold text-down hover:bg-down/10"
          >
            {confirmingDelete ? 'בטוח? לחיצה נוספת תמחק' : 'מחיקת המניה'}
          </button>
        )}
      </form>
    </div>
  )
}

const inputClass =
  'h-12 w-full rounded-xl bg-card px-3.5 text-base text-head ring-1 ring-line outline-none placeholder:text-muted focus:ring-2 focus:ring-up'

function ModeButton({
  active,
  onClick,
  label,
  hint,
}: {
  active: boolean
  onClick: () => void
  label: string
  hint: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex-1 rounded-lg py-2 transition-colors ${
        active ? 'bg-line-strong text-head' : 'text-body'
      }`}
    >
      <span className="block text-sm font-semibold">{label}</span>
      <span className="block text-xs opacity-70">{hint}</span>
    </button>
  )
}

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm text-body">
        {label}
        {hint && (
          <span dir="auto" className="text-muted">
            {' · '}
            {hint}
          </span>
        )}
      </span>
      {children}
    </label>
  )
}
