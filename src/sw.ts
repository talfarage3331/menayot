/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'

/**
 * The service worker.
 *
 * Hand-written rather than generated because it has to receive push messages,
 * and a generated worker has no place to put that. Everything above the push
 * handler is the precaching the generator used to do.
 */

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// Take over as soon as a new version installs, so a price-alert fix reaches
// people without waiting for every tab to close.
self.skipWaiting()
clientsClaim()

/** What the sender puts in the push payload. */
type PushPayload = {
  title: string
  body: string
  /** Ticker, used to group notifications so one stock replaces its own. */
  tag?: string
  /** Where to go when the notification is tapped. */
  url?: string
}

self.addEventListener('push', (event: PushEvent) => {
  const payload = readPayload(event)

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      lang: 'he',
      dir: 'rtl',
      tag: payload.tag,
      // The price moved; let it through rather than batching silently.
      renotify: Boolean(payload.tag),
      data: { url: payload.url ?? './' },
    } as NotificationOptions),
  )
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()

  const target = new URL(
    (event.notification.data as { url?: string } | undefined)?.url ?? './',
    self.location.href,
  ).href

  // Focus an open copy of the app if there is one; only open a new window
  // when there is not, so tapping an alert does not pile up tabs.
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
          return client.focus()
        }
      }
      return self.clients.openWindow(target)
    }),
  )
})

/**
 * A push with no payload, or one that is not ours, still deserves to show
 * something rather than be dropped silently.
 */
function readPayload(event: PushEvent): PushPayload {
  const fallback: PushPayload = {
    title: 'מניות',
    body: 'יש עדכון במחירים שהגדרת עליהם התראה.',
  }

  if (!event.data) return fallback

  try {
    const parsed = event.data.json() as Partial<PushPayload>
    if (typeof parsed?.title !== 'string' || typeof parsed?.body !== 'string') {
      return fallback
    }
    return {
      title: parsed.title,
      body: parsed.body,
      tag: typeof parsed.tag === 'string' ? parsed.tag : undefined,
      url: typeof parsed.url === 'string' ? parsed.url : undefined,
    }
  } catch {
    return fallback
  }
}
