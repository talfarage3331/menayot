import { useEffect, useState } from 'react'
import type { Holding } from '../types'
import {
  buildRegistration,
  describeDevice,
  existingSubscription,
  pushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from '../lib/push'

type Props = {
  holdings: Holding[]
  /** owner/repo, for the link to the secrets page. */
  repo: string
}

/**
 * Turns on push notifications that reach the phone even when the app is shut.
 *
 * The one manual step is unavoidable and is explained rather than hidden: a
 * browser cannot hand its subscription to a repository, so the user copies it
 * across once. Everything after that is automatic.
 */
export function PushSetup({ holdings, repo }: Props) {
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [blob, setBlob] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void existingSubscription().then((s) => {
      if (alive) setSubscribed(Boolean(s))
    })
    return () => {
      alive = false
    }
  }, [])

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true

  if (!pushSupported()) {
    // On iOS the push API does not exist in a Safari tab at all. Saying why
    // is more use than hiding the section.
    if (!isIos) return null
    return (
      <Shell>
        <Title>התראות לטלפון סגור</Title>
        <Body>
          באייפון זה עובד רק אחרי שמוסיפים את האפליקציה למסך הבית: כפתור
          השיתוף בספארי, ואז "הוספה למסך הבית". פתח אותה משם ותמצא כאן את
          ההפעלה.
        </Body>
      </Shell>
    )
  }

  const withAlerts = holdings.filter((h) => h.alertLow !== null || h.alertHigh !== null)

  const enable = async () => {
    setBusy(true)
    setError(null)
    try {
      const subscription = await subscribeToPush()
      const registration = buildRegistration(subscription, holdings, describeDevice())
      setBlob(JSON.stringify(registration))
      setSubscribed(true)
    } catch (caught) {
      setError(explain(caught))
    } finally {
      setBusy(false)
    }
  }

  const showCode = async () => {
    setBusy(true)
    setError(null)
    try {
      const subscription = await existingSubscription()
      if (!subscription) {
        setError('המנוי לא נמצא. כבה והפעל שוב את ההתראות.')
        return
      }
      setBlob(JSON.stringify(buildRegistration(subscription, holdings, describeDevice())))
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true)
    await unsubscribeFromPush()
    setSubscribed(false)
    setBlob(null)
    setBusy(false)
  }

  const copy = async () => {
    if (!blob) return
    try {
      await navigator.clipboard.writeText(blob)
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    } catch {
      setError('ההעתקה נכשלה. סמן את הטקסט והעתק ידנית.')
    }
  }

  return (
    <Shell tone={subscribed ? 'on' : 'off'}>
      <Title>התראות לטלפון סגור</Title>

      {subscribed === false && (
        <>
          <Body>
            {isIos && !isStandalone
              ? 'קודם הוסף את האפליקציה למסך הבית, אחרת האייפון לא ישלח התראות.'
              : 'נודיע לך גם כשהאפליקציה סגורה לגמרי, לפי הגבולות שהגדרת.'}
          </Body>
          <button
            type="button"
            onClick={enable}
            disabled={busy}
            className="mt-3 h-11 rounded-lg bg-up px-4 text-sm font-bold text-ink-950 disabled:opacity-60"
          >
            הפעלת התראות
          </button>
        </>
      )}

      {subscribed === true && !blob && (
        <>
          <Body>
            המכשיר הזה רשום. כדי שההתראות באמת יישלחו, קוד הרישום צריך להיות
            מודבק פעם אחת בהגדרות הריפו. אם כבר עשית את זה, אין מה לעשות.
          </Body>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={showCode}
              disabled={busy}
              className="h-11 rounded-lg bg-ink-700 px-4 text-sm font-semibold text-slate-200 ring-1 ring-ink-600 disabled:opacity-60"
            >
              הצגת קוד הרישום
            </button>
            <button
              type="button"
              onClick={disable}
              disabled={busy}
              className="h-11 rounded-lg px-4 text-sm font-semibold text-down hover:bg-down/10 disabled:opacity-60"
            >
              כיבוי
            </button>
          </div>
        </>
      )}

      {blob && (
        <div className="mt-3">
          <p className="text-xs leading-relaxed text-slate-400">
            העתק את הקוד, ואז פתח את{' '}
            <a
              href={`https://github.com/${repo}/settings/secrets/actions`}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-up underline"
            >
              הגדרות הסודות של הריפו
            </a>{' '}
            והדבק אותו בסוד בשם <code dir="ltr">PUSH_REGISTRATIONS</code>.
          </p>

          <textarea
            dir="ltr"
            readOnly
            value={blob}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-2 h-28 w-full resize-none rounded-xl bg-ink-900 p-3 font-mono text-[11px] leading-snug text-slate-300 ring-1 ring-ink-700"
          />

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copy}
              className="h-11 rounded-lg bg-up px-4 text-sm font-bold text-ink-950"
            >
              {copied ? 'הועתק' : 'העתקת הקוד'}
            </button>
            <button
              type="button"
              onClick={() => setBlob(null)}
              className="h-11 rounded-lg px-3 text-sm font-semibold text-slate-400"
            >
              סגירה
            </button>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            {withAlerts.length === 0
              ? 'שים לב: עוד לא הגדרת אף גבול מחיר, אז אין על מה להתריע. הגדר גבולות ואז הצג את הקוד שוב.'
              : `הקוד כולל ${withAlerts.length} ${
                  withAlerts.length === 1 ? 'התראה שהגדרת' : 'התראות שהגדרת'
                }. אם תשנה גבולות, הצג את הקוד שוב והדבק מחדש.`}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-down">
          {error}
        </p>
      )}
    </Shell>
  )
}

/**
 * Browsers report subscription failures in English and in their own words.
 * Translate the ones a user can actually act on, and keep the raw text only
 * as a tail for anything unrecognised.
 */
function explain(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught)
  const lower = raw.toLowerCase()

  if (lower.includes('permission')) {
    return 'הדפדפן לא נתן הרשאה להתראות. באייפון זה קורה כשהאפליקציה לא הותקנה למסך הבית; בדפדפן רגיל אפשר לבדוק את הרשאות האתר בהגדרות.'
  }
  if (lower.includes('not supported') || lower.includes('unsupported')) {
    return 'הדפדפן הזה לא תומך בהתראות פוש.'
  }
  if (lower.includes('abort') || lower.includes('network')) {
    return 'החיבור לשירות ההתראות נכשל. נסה שוב בעוד רגע.'
  }
  return `ההרשמה להתראות נכשלה. ${raw}`
}

function Shell({ children, tone = 'off' }: { children: React.ReactNode; tone?: 'on' | 'off' }) {
  return (
    <section
      className={`flex items-start gap-3 rounded-2xl bg-ink-800 p-4 ring-1 ${
        tone === 'on' ? 'ring-up/30' : 'ring-ink-700'
      }`}
    >
      <span className="text-xl" aria-hidden="true">
        📲
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  )
}

function Title({ children }: { children: React.ReactNode }) {
  return <p className="text-sm font-semibold text-slate-100">{children}</p>
}

function Body({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-sm leading-relaxed text-slate-400">{children}</p>
}
