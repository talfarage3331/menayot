#!/usr/bin/env node
/**
 * Sends price alerts as real push notifications — the kind that reach a phone
 * whose app is closed.
 *
 * A push message is a signed HTTPS POST to the browser vendor's push service,
 * so CI can send one with no server of our own. What CI cannot do is receive
 * anything from a browser, so each device's subscription arrives the only way
 * it can without a backend: the user copies it out of the app once and pastes
 * it into the PUSH_REGISTRATIONS secret.
 *
 * Usage: node scripts/send-push.mjs <prices.json> <state-in> <state-out> [--test]
 *
 * --test sends one notification to every registration and changes no state.
 * It exists so the owner can prove the chain works end to end the moment he
 * has pasted the secrets, instead of waiting for a real price crossing and
 * wondering which link is broken.
 *
 * Environment:
 *   VAPID_PRIVATE_KEY    required; the signing key. Without it this exits 0
 *                        and does nothing, so the price pipeline still runs.
 *   PUSH_REGISTRATIONS   required; JSON array of registrations from the app.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
// web-push v4 is ESM with named exports and no default.
import { sendNotification, setVapidDetails, WebPushError } from 'web-push'

/** Must match the key the app subscribes with. Public by design. */
const VAPID_PUBLIC_KEY =
  'BE2bJCaIjhFqDmlQor-AyRV1dekOXAXpdjd1z4ldrO9dOiURdx-bF4FPY5KkTbZ-VFGIVK3JRjfwShvmLjEP74U'

const CONTACT = 'https://github.com/talfarage3331/menayot'
const APP_URL = 'https://talfarage3331.github.io/menayot/'

async function main() {
  const args = process.argv.slice(2)
  const isTest = args.includes('--test')
  const [pricesPath, stateInPath, stateOutPath] = args.filter((a) => !a.startsWith('--'))
  // A test needs no prices and no state, so it takes no paths.
  if (!isTest && (!pricesPath || !stateOutPath)) {
    console.error('usage: node scripts/send-push.mjs <prices.json> <state-in> <state-out> [--test]')
    process.exit(1)
  }

  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const registrationsRaw = process.env.PUSH_REGISTRATIONS?.trim()

  // Not configured yet is a normal state, not a failure: the prices half of
  // the pipeline must keep working while push is still being set up.
  if (!privateKey || !registrationsRaw) {
    console.error('push not configured (VAPID_PRIVATE_KEY or PUSH_REGISTRATIONS missing); skipping')
    if (isTest) process.exit(1)
    await writeFile(stateOutPath, JSON.stringify(await readState(stateInPath)) + '\n', 'utf8')
    return
  }

  const registrations = parseRegistrations(registrationsRaw)
  if (registrations.length === 0) {
    console.error('no usable registrations; skipping')
    if (isTest) process.exit(1)
    await writeFile(stateOutPath, JSON.stringify(await readState(stateInPath)) + '\n', 'utf8')
    return
  }

  setVapidDetails(CONTACT, VAPID_PUBLIC_KEY, privateKey)

  if (isTest) {
    // A test touches no state, so which thresholds are recorded as already
    // breached is left exactly as it was.
    await sendTest(registrations)
    return
  }

  const quotes = JSON.parse(await readFile(pricesPath, 'utf8')).quotes ?? {}
  const previous = await readState(stateInPath)
  const next = {}

  let sent = 0
  let failed = 0
  let gone = 0

  for (const registration of registrations) {
    const endpoint = registration.subscription?.endpoint
    if (!endpoint) continue
    const device = registration.device || 'device'

    for (const alert of registration.alerts ?? []) {
      const quote = quotes[alert.symbol]
      const key = stateKey(endpoint, alert.symbol)

      // Without a live price there is nothing to compare, so carry the old
      // side forward rather than pretend the price came back into range.
      if (!quote || typeof quote.price !== 'number') {
        if (previous[key]) next[key] = previous[key]
        continue
      }

      const side = sideFor(alert, quote.price)
      if (side) next[key] = side

      // Fire on the transition into a breach only. The side is remembered
      // until the price comes back inside the band, so one crossing is one
      // notification rather than one per run.
      if (!side || previous[key] === side) continue

      const threshold = side === 'high' ? alert.high : alert.low
      const payload = {
        title: `${alert.symbol} ${side === 'high' ? '▲' : '▼'}`,
        body:
          `${alert.symbol} ${side === 'high' ? 'עלתה אל מעל' : 'ירדה אל מתחת'} ` +
          `ל־${money(threshold)}. המחיר כעת ${money(quote.price)}.`,
        tag: `${alert.symbol}:${side}`,
        url: APP_URL,
      }

      try {
        await sendNotification(registration.subscription, JSON.stringify(payload), {
          TTL: 3600,
          urgency: 'high',
        })
        sent += 1
        console.error(`sent ${alert.symbol} ${side} to ${device}`)
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : undefined
        if (status === 404 || status === 410) {
          // The browser threw this subscription away. Nothing to do but say
          // so; the user re-registers from the app when they notice.
          gone += 1
          console.error(`subscription for ${device} is gone (${status}); it needs re-registering`)
        } else {
          failed += 1
          console.error(`failed ${alert.symbol} to ${device}: ${status ?? error?.message}`)
        }
      }
    }
  }

  await writeFile(stateOutPath, JSON.stringify(next) + '\n', 'utf8')
  console.error(`push: ${sent} sent, ${failed} failed, ${gone} expired`)
}

/** One notification per registered device, to prove the chain works. */
async function sendTest(registrations) {
  let sent = 0
  let failed = 0

  for (const registration of registrations) {
    const device = registration.device || 'device'
    const payload = {
      title: 'מניות — בדיקה',
      body: `ההתראות עובדות. ${registration.alerts?.length ?? 0} גבולות רשומים למכשיר הזה.`,
      tag: 'test',
      url: APP_URL,
    }

    try {
      await sendNotification(registration.subscription, JSON.stringify(payload), { TTL: 600 })
      sent += 1
      console.error(`test sent to ${device}`)
    } catch (error) {
      failed += 1
      const status = error instanceof WebPushError ? error.statusCode : undefined
      console.error(`test failed to ${device}: ${status ?? error?.message}`)
    }
  }

  console.error(`test push: ${sent} sent, ${failed} failed`)
}

function parseRegistrations(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    console.error('PUSH_REGISTRATIONS is not valid JSON; skipping')
    return []
  }

  // One device pastes an object; several paste an array. Accept both.
  const list = Array.isArray(parsed) ? parsed : [parsed]
  return list.filter((entry) => entry?.subscription?.endpoint && Array.isArray(entry.alerts))
}

function sideFor(alert, price) {
  if (typeof alert.high === 'number' && price >= alert.high) return 'high'
  if (typeof alert.low === 'number' && price <= alert.low) return 'low'
  return undefined
}

/** Endpoints are long and secret-ish; hash them so the state file is neither. */
function stateKey(endpoint, symbol) {
  return `${createHash('sha256').update(endpoint).digest('hex').slice(0, 16)}:${symbol}`
}

async function readState(path) {
  if (!path) return {}
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function money(value) {
  return typeof value === 'number'
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value)
    : '—'
}

main().catch((error) => {
  // A broken sender must never take the price pipeline down with it.
  console.error('push sender failed:', error.message)
  process.exit(0)
})
