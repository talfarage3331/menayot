/**
 * The earnings calendar.
 *
 * Six free sources were tried for this and five refuse datacenter addresses
 * outright — Nasdaq answers 520 to a Cloudflare address, the SEC answers 403,
 * and the quote provider's own fundamentals endpoint wants a session token.
 * This one answers, and one request returns the whole market's calendar for
 * the next three months, so a key with a small daily allowance is plenty.
 *
 * Without `ALPHAVANTAGE_KEY` this does nothing and says so. The earnings
 * parts of the app simply do not appear, which is what they already do.
 */

const ENDPOINT = 'https://www.alphavantage.co/query'
const TIMEOUT_MS = 30_000

export type EarningsEntry = {
  date: string
  when: 'pre' | 'post' | 'unknown'
  epsForecast: number | null
  lastYearEps: number | null
  fiscalQuarterEnding: string | null
  marketCap: number | null
}

export type EarningsFeed = {
  updatedAt: string
  daysAhead: number
  count: number
  earnings: Record<string, EarningsEntry>
}

/**
 * Fetches the calendar and keeps the soonest upcoming report for each tracked
 * symbol. Returns null when there is no key, or when the response is not a
 * calendar — this provider answers 200 with a JSON error note when it is rate
 * limited, which a naive parse would turn into an empty calendar.
 */
export async function fetchEarnings(
  apiKey: string,
  symbols: string[],
): Promise<EarningsFeed | null> {
  const url =
    `${ENDPOINT}?function=EARNINGS_CALENDAR&horizon=3month&apikey=${encodeURIComponent(apiKey)}`

  const response = await fetch(url, {
    headers: { 'user-agent': 'menayot-app (+https://github.com/talfarage3331/menayot)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`earnings source returned ${response.status}`)

  const text = await response.text()

  // Rate limits and bad keys come back as JSON with a 200, not as an error.
  if (text.trimStart().startsWith('{')) {
    throw new Error(`earnings source refused: ${text.slice(0, 160)}`)
  }

  const earnings = parseCalendar(text, new Set(symbols))
  if (Object.keys(earnings).length === 0) return null

  return {
    updatedAt: new Date().toISOString(),
    daysAhead: 90,
    count: Object.keys(earnings).length,
    earnings,
  }
}

/**
 * The calendar arrives as CSV:
 * symbol,name,reportDate,fiscalDateEnding,estimate,currency,timeOfTheDay
 *
 * Rows are already in date order, so the first appearance of a symbol is its
 * next report and later ones are ignored.
 */
export function parseCalendar(csv: string, tracked: Set<string>): Record<string, EarningsEntry> {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '')
  if (lines.length < 2) return {}

  const header = lines[0].split(',').map((name) => name.trim())
  const at = (name: string) => header.indexOf(name)

  const iSymbol = at('symbol')
  const iDate = at('reportDate')
  const iFiscal = at('fiscalDateEnding')
  const iEstimate = at('estimate')
  const iWhen = at('timeOfTheDay')

  if (iSymbol < 0 || iDate < 0) return {}

  const out: Record<string, EarningsEntry> = {}

  for (const line of lines.slice(1)) {
    const cells = splitRow(line)
    const symbol = (cells[iSymbol] ?? '').trim().toUpperCase()
    const date = (cells[iDate] ?? '').trim()

    if (!symbol || !tracked.has(symbol) || out[symbol]) continue
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue

    out[symbol] = {
      date,
      when: normaliseWhen(iWhen >= 0 ? cells[iWhen] : ''),
      epsForecast: toNumber(iEstimate >= 0 ? cells[iEstimate] : ''),
      // This source carries neither, and the app already renders without them.
      lastYearEps: null,
      marketCap: null,
      fiscalQuarterEnding: iFiscal >= 0 ? (cells[iFiscal] || '').trim() || null : null,
    }
  }

  return out
}

/** Company names contain commas, so quoted fields have to be respected. */
function splitRow(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]

    if (char === '"') {
      // A doubled quote inside a quoted field is a literal quote.
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        quoted = !quoted
      }
      continue
    }

    if (char === ',' && !quoted) {
      cells.push(current)
      current = ''
      continue
    }

    current += char
  }

  cells.push(current)
  return cells
}

function normaliseWhen(value: string | undefined): 'pre' | 'post' | 'unknown' {
  const text = (value ?? '').trim().toLowerCase()
  if (text.includes('pre')) return 'pre'
  if (text.includes('post') || text.includes('after')) return 'post'
  return 'unknown'
}

function toNumber(value: string | undefined): number | null {
  if (!value) return null
  const parsed = Number.parseFloat(value.trim())
  return Number.isFinite(parsed) ? parsed : null
}
