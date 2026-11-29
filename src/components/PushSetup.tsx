import { useEffect, useRef, useState } from 'react'
import type { Holding } from '../types'
import {
  alertsFor,
  disablePush,
  enablePush,
  existingSubscription,
  pushSupported,
  sendTestPush,
  syncRegistration,
} from '../lib/push'

type Props = {
  holdings: Holding[]
}

/**
 * Turns on notifications that reach the phone even when the app is shut.
 *
 * One tap, and nothing else: the Worker holds the subscription and does the
 * sending. Granting permission still happens on the device, because only the
 * device can grant it.
 */
export function PushSetup({ holdings }: Props) {
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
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

  // Thresholds live on the device; the sender needs them. Push the current
  // set up whenever it changes so an edited band takes effect without the
  // user thinking about it.
  const lastSent = useRef<string>('')
  useEffect(() => {
    if (!subscribed) return

    const snapshot = JSON.stringify(alertsFor(holdings))
    if (snapshot === lastSent.current) return

    const timer = setTimeout(() => {
      void (async () => {
        const subscription = await existingSubscription()
        if (!subscription) return
        try {
          await syncRegistration(subscription, holdings)
          lastSent.current = snapshot
        } catch {
          // Transient: the next change, or the next app open, retries.
        }
      })()
    }, 1500)

    return () => clearTimeout(timer)
  }, [subscribed, holdings])

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true

  if (!pushSupported()) {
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

  const run = async (action: () => Promise<void>, success?: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      if (success) setNotice(success)
    } catch (caught) {
      setError(explain(caught))
    } finally {
      setBusy(false)
    }
  }

  const alertCount = alertsFor(holdings).length

  return (
    <Shell tone={subscribed ? 'on' : 'off'}>
      <Title>התראות לטלפון סגור</Title>

      {subscribed === false && (
        <>
          <Body>
            {isIos && !isStandalone
              ? 'קודם הוסף את האפליקציה למסך הבית, אחרת האייפון לא ישלח התראות.'
              : 'נודיע לך גם כשהאפליקציה סגורה לגמרי, לפי הגבולות שהגדרת. לחיצה אחת וזהו.'}
          </Body>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await enablePush(holdings)
                setSubscribed(true)
              })
            }
            disabled={busy}
            className="mt-3 h-11 rounded-lg bg-up px-4 text-sm font-bold text-ink-950 disabled:opacity-60"
          >
            הפעלת התראות
          </button>
        </>
      )}

      {subscribed === true && (
        <>
          <Body>
            {alertCount === 0
              ? 'ההתראות פעילות, אבל עוד לא הגדרת אף גבול מחיר — אז אין על מה להתריע. פתח מניה והגדר גבול עליון או תחתון.'
              : `ההתראות פעילות. ${alertCount} ${
                  alertCount === 1 ? 'גבול מחיר במעקב' : 'גבולות מחיר במעקב'
                }, ומתעדכנים לבד כשתשנה אותם.`}
          </Body>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => run(sendTestPush, 'נשלחה התראת בדיקה. היא אמורה להופיע תוך שניות.')}
              disabled={busy}
              className="h-11 rounded-lg bg-ink-700 px-4 text-sm font-semibold text-slate-200 ring-1 ring-ink-600 disabled:opacity-60"
            >
              שליחת בדיקה
            </button>
            <button
              type="button"
              onClick={() =>
                run(async () => {
                  await disablePush()
                  setSubscribed(false)
                })
              }
              disabled={busy}
              className="h-11 rounded-lg px-4 text-sm font-semibold text-down hover:bg-down/10 disabled:opacity-60"
            >
              כיבוי
            </button>
          </div>
        </>
      )}

      {notice && <p className="mt-3 text-sm font-medium text-up">{notice}</p>}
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
 * Translate the ones a user can act on, and keep the raw text only as a tail
 * for anything unrecognised.
 */
function explain(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught)
  const lower = raw.toLowerCase()

  if (lower.includes('permission') || raw.includes('לא אישרת')) {
    return 'הדפדפן לא נתן הרשאה להתראות. באייפון זה קורה כשהאפליקציה לא הותקנה למסך הבית; בדפדפן רגיל אפשר לבדוק את הרשאות האתר בהגדרות.'
  }
  if (lower.includes('not supported') || lower.includes('unsupported')) {
    return 'הדפדפן הזה לא תומך בהתראות פוש.'
  }
  if (lower.includes('abort') || lower.includes('network') || lower.includes('failed to fetch')) {
    return 'אין כרגע חיבור לשרת ההתראות. נסה שוב בעוד רגע.'
  }
  return raw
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
