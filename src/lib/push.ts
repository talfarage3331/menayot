import type { Holding } from '../types'
import { hasAlerts } from './alerts'

/**
 * Push notifications that reach a phone whose app is closed.
 *
 * A Worker holds each device's subscription and sends the notifications, so
 * turning this on is one tap and nothing else: no copying, no pasting, no
 * account. Granting permission still happens on the device, because only the
 * device can do that — which is the entire point of the permission model.
 */

export const API_BASE = 'https://menayot.talfarage3331.workers.dev'

/**
 * The public half of the signing key. Public by design: it identifies this
 * app to the push service and is useless on its own. Its private half lives
 * only as a Worker secret.
 */
const VAPID_PUBLIC_KEY =
  'BE2bJCaIjhFqDmlQor-AyRV1dekOXAXpdjd1z4ldrO9dOiURdx-bF4FPY5KkTbZ-VFGIVK3JRjfwShvmLjEP74U'

const TIMEOUT_MS = 15_000

/** One holding's thresholds, in the shape the Worker expects. */
export type PushAlert = {
  symbol: string
  /** Shown in the notification when it is Hebrew — "לאומי", not "LUMI.TA". */
  name: string
  low: number | null
  high: number | null
}

export function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof PushManager !== 'undefined'
  )
}

export async function existingSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  try {
    const registration = await navigator.serviceWorker.ready
    return await registration.pushManager.getSubscription()
  } catch {
    return null
  }
}

/**
 * Subscribes this browser and tells the Worker about it. Must be called from
 * a tap: the permission prompt is refused without a user gesture, and on iOS
 * it does not exist at all until the app is on the home screen.
 */
export async function enablePush(holdings: Holding[]): Promise<void> {
  if (!pushSupported()) throw new Error('הדפדפן הזה לא תומך בהתראות פוש')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('לא אישרת התראות')

  const registration = await navigator.serviceWorker.ready
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      // Required by every browser: a push that shows nothing is not allowed.
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    }))

  await syncRegistration(subscription, holdings)
}

/**
 * Sends the current thresholds up. Called whenever they change, so the Worker
 * never alerts on a band the user has since moved.
 */
export async function syncRegistration(
  subscription: PushSubscription,
  holdings: Holding[],
): Promise<void> {
  const response = await fetch(`${API_BASE}/v1/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      device: describeDevice(),
      subscription: subscription.toJSON(),
      alerts: alertsFor(holdings),
    }),
  })

  if (!response.ok) throw new Error(`הרישום לשרת נכשל (${response.status})`)
}

export async function disablePush(): Promise<void> {
  const subscription = await existingSubscription()
  if (!subscription) return

  // Tell the Worker first; a subscription it keeps writing to after the
  // browser has dropped it is just noise in its logs.
  try {
    await fetch(`${API_BASE}/v1/unregister`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    })
  } catch {
    // Unsubscribing locally still matters even if the Worker was unreachable.
  }

  await subscription.unsubscribe()
}

/** Asks the Worker to send one notification now, to prove the chain works. */
export async function sendTestPush(): Promise<void> {
  const subscription = await existingSubscription()
  if (!subscription) throw new Error('המכשיר הזה לא רשום להתראות')

  const response = await fetch(`${API_BASE}/v1/test-push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  })

  const result = (await response.json().catch(() => null)) as { ok?: boolean } | null
  if (!response.ok || !result?.ok) {
    throw new Error('השרת לא הצליח לשלוח. נסה לכבות ולהפעיל את ההתראות מחדש.')
  }
}

/** Only holdings with a threshold matter to the sender. */
export function alertsFor(holdings: Holding[]): PushAlert[] {
  return holdings.filter(hasAlerts).map((holding) => ({
    symbol: holding.symbol,
    name: holding.name.slice(0, 40),
    low: holding.alertLow,
    high: holding.alertHigh,
  }))
}

/** A short name so several devices can be told apart. */
export function describeDevice(): string {
  const agent = navigator.userAgent
  if (/iphone/i.test(agent)) return 'iPhone'
  if (/ipad/i.test(agent)) return 'iPad'
  if (/android/i.test(agent)) return 'Android'
  if (/mac/i.test(agent)) return 'Mac'
  if (/windows/i.test(agent)) return 'Windows'
  return 'מכשיר'
}

/** The push API wants the key as bytes, not the base64url text it ships in. */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
  const standard = padded.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(standard)

  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}
