import type { Holding } from '../types'
import { API_BASE } from './push'
import { isHolding } from './storage'

/**
 * Syncing a portfolio between devices, with no account.
 *
 * Identity is a random code the app generates. Whoever holds the code can
 * read and write that portfolio, which is the whole security model — so the
 * code is long enough not to be guessed, and is treated as a secret in the
 * interface rather than as a username.
 *
 * Last write wins. Two devices editing at once will have one overwrite the
 * other; for one person moving between a phone and a laptop that is the right
 * trade for keeping this simple.
 */

const CODE_KEY = 'menayot.syncCode'
const TIMEOUT_MS = 15_000

/** No I, O, 0 or 1: a code gets read aloud and typed on another device. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 12

export function currentCode(): string | null {
  try {
    const stored = localStorage.getItem(CODE_KEY)
    return stored && isValidCode(stored) ? stored : null
  } catch {
    return null
  }
}

export function saveCode(code: string): void {
  try {
    localStorage.setItem(CODE_KEY, code)
  } catch {
    // Without storage the code lasts this session only, which still syncs.
  }
}

export function forgetCode(): void {
  try {
    localStorage.removeItem(CODE_KEY)
  } catch {
    // Nothing to do; the in-memory state has already been cleared.
  }
}

export function isValidCode(code: string): boolean {
  return /^[A-Z0-9]{8,32}$/.test(code)
}

export function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH))
  return [...bytes].map((byte) => ALPHABET[byte % ALPHABET.length]).join('')
}

/** Formats a code in threes so it can be read off a screen without losing place. */
export function formatCode(code: string): string {
  return code.replace(/(.{4})/g, '$1 ').trim()
}

export async function uploadPortfolio(code: string, holdings: Holding[]): Promise<void> {
  const response = await fetch(`${API_BASE}/v1/portfolio/${code}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({ version: 2, holdings, savedAt: new Date().toISOString() }),
  })
  if (!response.ok) throw new Error(`השמירה נכשלה (${response.status})`)
}

export type PullResult = { holdings: Holding[]; savedAt: string | null }

export async function downloadPortfolio(code: string): Promise<PullResult> {
  const response = await fetch(`${API_BASE}/v1/portfolio/${code}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })

  if (response.status === 404) throw new Error('לא נמצא תיק עם הקוד הזה')
  if (!response.ok) throw new Error(`הטעינה נכשלה (${response.status})`)

  const body = (await response.json()) as { holdings?: unknown; savedAt?: unknown }
  if (!Array.isArray(body.holdings)) throw new Error('הנתונים בשרת פגומים')

  // Validate the same way a restored file is validated: a corrupt record
  // must not reach the portfolio.
  const holdings = body.holdings.filter(isHolding)
  if (holdings.length === 0 && body.holdings.length > 0) {
    throw new Error('הנתונים בשרת פגומים')
  }

  return {
    holdings,
    savedAt: typeof body.savedAt === 'string' ? body.savedAt : null,
  }
}
