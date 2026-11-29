import { useEffect, useRef, useState } from 'react'
import type { Holding } from '../types'
import {
  currentCode,
  downloadPortfolio,
  forgetCode,
  formatCode,
  generateCode,
  isValidCode,
  saveCode,
  uploadPortfolio,
} from '../lib/sync'

type Props = {
  holdings: Holding[]
  onReplace: (holdings: Holding[]) => void
}

/**
 * Keeps the portfolio on the server under a random code, so the same holdings
 * open on a second device.
 *
 * The code is the only credential there is, so it is shown as something to
 * guard rather than as a username, and typing someone else's is the one way
 * to read their portfolio.
 */
export function SyncPanel({ holdings, onReplace }: Props) {
  const [code, setCode] = useState<string | null>(currentCode)
  const [entry, setEntry] = useState('')
  const [entering, setEntering] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Upload whenever the holdings change, debounced so a burst of edits is one
  // write. The first upload happens when syncing is switched on.
  const lastSent = useRef<string>('')
  useEffect(() => {
    if (!code) return

    const snapshot = JSON.stringify(holdings)
    if (snapshot === lastSent.current) return

    const timer = setTimeout(() => {
      void uploadPortfolio(code, holdings)
        .then(() => {
          lastSent.current = snapshot
          setStatus('נשמר בשרת')
          setTimeout(() => setStatus(null), 2500)
        })
        .catch(() => {
          // Transient: the next edit, or the next app open, retries. The
          // portfolio is still safe on the device either way.
        })
    }, 2000)

    return () => clearTimeout(timer)
  }, [code, holdings])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'משהו השתבש')
    } finally {
      setBusy(false)
    }
  }

  const start = () =>
    run(async () => {
      const fresh = generateCode()
      await uploadPortfolio(fresh, holdings)
      saveCode(fresh)
      lastSent.current = JSON.stringify(holdings)
      setCode(fresh)
      setStatus('הסנכרון פעיל')
    })

  const pull = () =>
    run(async () => {
      const typed = entry.replace(/\s+/g, '').toUpperCase()
      if (!isValidCode(typed)) throw new Error('הקוד לא תקין')

      const { holdings: pulled } = await downloadPortfolio(typed)
      onReplace(pulled)
      saveCode(typed)
      lastSent.current = JSON.stringify(pulled)
      setCode(typed)
      setEntering(false)
      setEntry('')
      setStatus(`נטענו ${pulled.length} אחזקות מהשרת`)
    })

  const stop = () => {
    forgetCode()
    setCode(null)
    setStatus(null)
  }

  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setStatus('הקוד הועתק')
      setTimeout(() => setStatus(null), 2500)
    } catch {
      setError('ההעתקה נכשלה. סמן את הקוד והעתק ידנית.')
    }
  }

  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-line">
      <h2 className="text-sm font-semibold text-head">סנכרון בין מכשירים</h2>

      {!code && !entering && (
        <>
          <p className="mt-1 text-xs leading-relaxed text-body">
            שמירת התיק בשרת תחת קוד אקראי, כדי שאותן אחזקות ייפתחו גם בטלפון
            אחר או במחשב. בלי מייל ובלי סיסמה.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={start}
              disabled={busy}
              className="h-11 rounded-lg bg-line px-4 text-sm font-semibold text-sub ring-1 ring-line-strong disabled:opacity-60"
            >
              הפעלת סנכרון
            </button>
            <button
              type="button"
              onClick={() => setEntering(true)}
              className="h-11 rounded-lg px-4 text-sm font-semibold text-body"
            >
              יש לי כבר קוד
            </button>
          </div>
        </>
      )}

      {entering && (
        <>
          <p className="mt-1 text-xs leading-relaxed text-body">
            הזן את הקוד מהמכשיר השני. התיק שבמכשיר הזה יוחלף במה שנשמר שם.
          </p>
          <input
            dir="ltr"
            value={entry}
            onChange={(event) => setEntry(event.target.value)}
            placeholder="ABCD EFGH JKLM"
            autoCapitalize="characters"
            className="mt-2 h-12 w-full rounded-xl bg-card px-3.5 text-center font-mono text-base tracking-widest text-head ring-1 ring-line outline-none placeholder:text-muted focus:ring-2 focus:ring-up"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={pull}
              disabled={busy}
              className="h-11 rounded-lg bg-up px-4 text-sm font-bold text-white disabled:opacity-60"
            >
              טעינה
            </button>
            <button
              type="button"
              onClick={() => {
                setEntering(false)
                setEntry('')
                setError(null)
              }}
              className="h-11 rounded-lg px-4 text-sm font-semibold text-body"
            >
              ביטול
            </button>
          </div>
        </>
      )}

      {code && (
        <>
          <p className="mt-1 text-xs leading-relaxed text-body">
            התיק נשמר בשרת ומתעדכן לבד. במכשיר אחר, פתח את האפליקציה, בחר
            "יש לי כבר קוד" והזן את זה:
          </p>
          <p
            dir="ltr"
            className="mt-2 rounded-xl bg-card py-3 text-center font-mono text-lg tracking-widest text-head ring-1 ring-line"
          >
            {formatCode(code)}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            מי שמחזיק את הקוד יכול לראות את התיק ולשנות אותו. שמור עליו כמו על
            סיסמה.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={copy}
              className="h-11 rounded-lg bg-line px-4 text-sm font-semibold text-sub ring-1 ring-line-strong"
            >
              העתקת הקוד
            </button>
            <button
              type="button"
              onClick={stop}
              className="h-11 rounded-lg px-4 text-sm font-semibold text-down hover:bg-down/10"
            >
              ניתוק המכשיר
            </button>
          </div>
        </>
      )}

      {status && <p className="mt-3 text-sm font-medium text-up">{status}</p>}
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-down">
          {error}
        </p>
      )}
    </section>
  )
}
