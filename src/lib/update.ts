/**
 * Keeps an installed app on the newest version, without anyone deleting and
 * re-adding it.
 *
 * Browsers look for a new service worker when a page is navigated to. A
 * home-screen app on a phone is mostly not navigated to — it is resumed from
 * the background, sometimes for days — so it never looked, and the only way
 * to get a fix was to remove the app and add it again. This asks for an
 * update on start, whenever the app comes back to the foreground, and every
 * half hour while it stays open.
 *
 * The new worker takes over by itself (skipWaiting in sw.ts). When it does,
 * the page reloads into the new code — at once if nobody is typing, or as
 * soon as they stop. The portfolio is in localStorage, so a reload loses
 * nothing.
 */

const CHECK_EVERY_MS = 30 * 60_000
const SW_URL = `${import.meta.env.BASE_URL}sw.js`

export function startUpdates(): void {
  if (!('serviceWorker' in navigator)) return

  // The first install also fires controllerchange, and reloading a first
  // visit is pointless; only a replacement is worth a reload. Tracked as it
  // changes, not read once: on a first visit there is no controller at
  // startup, and reading it once would ignore every update for the rest of
  // that session.
  let controlled = Boolean(navigator.serviceWorker.controller)
  let reloading = false

  const reload = () => {
    if (reloading) return
    reloading = true
    window.location.reload()
  }

  const reloadWhenSafe = () => {
    const typing = document.activeElement?.matches('input, textarea, select')
    if (document.visibilityState === 'hidden' || !typing) {
      reload()
      return
    }
    // Someone is mid-entry. Wait until they leave the field or the app.
    const later = () => {
      document.removeEventListener('focusout', later)
      document.removeEventListener('visibilitychange', later)
      reload()
    }
    document.addEventListener('focusout', later, { once: true })
    document.addEventListener('visibilitychange', later, { once: true })
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (controlled) reloadWhenSafe()
    controlled = true
  })

  // A newly activated worker asks every open page whether it updates itself;
  // a page that stays silent gets reloaded from the worker's side. This page
  // does — and waits for someone to finish typing — so it says so.
  navigator.serviceWorker.onmessage = (event) => {
    if (event.data === 'updates-itself?') event.ports[0]?.postMessage('self-updating')
  }

  void navigator.serviceWorker
    .register(SW_URL, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' })
    .then((registration) => {
      const check = () => {
        // A failed check is just a missed chance; the next one will do.
        registration.update().catch(() => {})
      }

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
      setInterval(check, CHECK_EVERY_MS)
    })
    .catch(() => {
      // No service worker means no offline copy and no push, but the app
      // itself still works from the network.
    })
}
