import type { Holding } from '../types'
import { hasAlerts } from './alerts'

/**
 * Real push notifications — the kind that reach a phone whose app is closed.
 *
 * There is no server here. A push message is just a signed HTTPS POST to the
 * browser vendor's push service, and a GitHub Action can send that. What an
 * Action cannot do is receive anything from a browser, so the one link this
 * design cannot automate is getting a subscription out of the phone and into
 * the repository: the user copies a block of text once and pastes it into a
 * repository secret. That is the whole price of admission — no accounts, no
 * services, no money.
 *
 * The public half of the signing key is below. It is public by design; it
 * identifies this app to the push service and is useless on its own.
 */
const VAPID_PUBLIC_KEY =
  'BE2bJCaIjhFqDmlQor-AyRV1dekOXAXpdjd1z4ldrO9dOiURdx-bF4FPY5KkTbZ-VFGIVK3JRjfwShvmLjEP74U'

/** One holding's thresholds, in the shape the sender expects. */
export type PushAlert = {
  symbol: string
  low: number | null
  high: number | null
}

/** Exactly what the user pastes into the repository secret. */
export type PushRegistration = {
  version: 1
  /** Free-text label so several devices can be told apart in the secret. */
  device: string
  subscription: PushSubscriptionJSON
  alerts: PushAlert[]
}

export function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof PushManager !== 'undefined'
  )
}

/** The subscription this browser already holds, if any. */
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
 * Subscribes this browser to push. Must be called from a tap: the permission
 * prompt it triggers is refused without a user gesture, and on iOS it does
 * not exist at all until the app is on the home screen.
 */
export async function subscribeToPush(): Promise<PushSubscription> {
  if (!pushSupported()) throw new Error('הדפדפן הזה לא תומך בהתראות פוש')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('לא אישרת התראות')

  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  if (existing) return existing

  return registration.pushManager.subscribe({
    // Required by every browser: a push that shows nothing is not allowed.
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
  })
}

export async function unsubscribeFromPush(): Promise<void> {
  const subscription = await existingSubscription()
  await subscription?.unsubscribe()
}

/**
 * Builds the block of text the user pastes. Only holdings that actually have
 * a threshold are included — the sender has nothing to do with the rest, and
 * leaving them out keeps the blob small and the user's full portfolio out of
 * it.
 */
export function buildRegistration(
  subscription: PushSubscription,
  holdings: Holding[],
  device: string,
): PushRegistration {
  return {
    version: 1,
    device,
    subscription: subscription.toJSON(),
    alerts: holdings.filter(hasAlerts).map((holding) => ({
      symbol: holding.symbol,
      low: holding.alertLow,
      high: holding.alertHigh,
    })),
  }
}

/**
 * A short, stable-ish name for this device, so a secret holding several
 * registrations can be read by a human.
 */
export function describeDevice(): string {
  const agent = navigator.userAgent
  if (/iphone/i.test(agent)) return 'iPhone'
  if (/ipad/i.test(agent)) return 'iPad'
  if (/android/i.test(agent)) return 'Android'
  if (/mac/i.test(agent)) return 'Mac'
  if (/windows/i.test(agent)) return 'Windows'
  return 'מכשיר'
}

/**
 * The push API wants the key as bytes, not as the base64url text it ships in.
 *
 * The array is built over an explicit ArrayBuffer because `BufferSource` does
 * not accept a view that might sit on a SharedArrayBuffer.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
  const standard = padded.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(standard)

  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}
