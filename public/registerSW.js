// Kept for pages built before lib/update.ts. Their index.html still asks for
// this file; registering here gives them one more chance to find the new
// service worker, which then reloads them onto the current version.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/menayot/sw.js', { scope: '/menayot/' })
  })
}
