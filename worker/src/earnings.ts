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
 * The free allowance is 25 requests a day, so the budget is spent carefully:
 * one request for the whole market first, and only if that comes back empty
 * a handful of per-symbol requests for the stocks someone actually watches.
 */
const PER_SYMBOL_BUDGET = 15
/** The source refuses a second request inside the same second. */
const GAP_MS = 1300

export type FetchOutcome = {
  feed: EarningsFeed | null
  /** Plain-language reason when nothing came back, for the log. */
  note: string
  requestsUsed: number
}

/**
 * Fetches the calendar and keeps the soonest upcoming report for each symbol.
 *
 * `priority` are the symbols someone has an alert or a holding on; they are
 * the ones worth spending per-symbol requests on when the cheap whole-market
 * call yields nothing.
 */
export async function fetchEarnings(
  apiKey: string,
  symbols: string[],
  priority: string[] = [],
): Promise<FetchOutcome> {
  const tracked = new Set(symbols)
  let requestsUsed = 0

  const wholeMarket = await request(apiKey, { horizon: '3month' })
  requestsUsed += 1

  // A used-up allowance means nothing more will work today, so stop. Any
  // other refusal — an empty object, this endpoint being off the plan — is
  // specific to the whole-market call, and the per-symbol fallback below is
  // still worth trying.
  if (wholeMarket.exhausted) {
    return { feed: null, note: wholeMarket.refusal as string, requestsUsed }
  }

  let earnings = wholeMarket.refusal ? {} : parseCalendar(wholeMarket.text, tracked)
  const wholeMarketNote = wholeMarket.refusal

  // Falling back to a few named symbols still answers the question for the
  // stocks that someone actually follows.
  if (Object.keys(earnings).length === 0) {
    const wanted = priority.filter((symbol) => tracked.has(symbol)).slice(0, PER_SYMBOL_BUDGET)
    if (wanted.length === 0) {
      return {
        feed: null,
        note:
          (wholeMarketNote ?? 'the whole-market calendar was empty') +
          ', and nobody is following a symbol to ask about individually',
        requestsUsed,
      }
    }

    for (const symbol of wanted) {
      await sleep(GAP_MS)
      const one = await request(apiKey, { symbol, horizon: '3month' })
      requestsUsed += 1

      // One symbol being unavailable should not discard the ones already
      // gathered; a used-up allowance should stop the loop.
      if (one.exhausted) break
      if (one.refusal) continue
      Object.assign(earnings, parseCalendar(one.text, tracked))
    }
  }

  const count = Object.keys(earnings).length
  if (count === 0) {
    return {
      feed: null,
      note: wholeMarketNote ?? 'the source answered but listed no upcoming reports',
      requestsUsed,
    }
  }

  return {
    feed: { updatedAt: new Date().toISOString(), daysAhead: 90, count, earnings },
    note: `${count} symbols, ${requestsUsed} request(s)`,
    requestsUsed,
  }
}

/**
 * One call. Refusals arrive as JSON with a 200 — a rate limit, a bad key, or
 * an endpoint off this plan — so they are detected by shape, not by status,
 * and returned rather than thrown so the caller can say which it was.
 */
async function request(
  apiKey: string,
  params: Record<string, string>,
): Promise<{ text: string; refusal?: string; exhausted?: boolean }> {
  const query = new URLSearchParams({
    function: 'EARNINGS_CALENDAR',
    apikey: apiKey,
    ...params,
  })

  const response = await fetch(`${ENDPOINT}?${query}`, {
    headers: { 'user-agent': 'menayot-app (+https://github.com/talfarage3331/menayot)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) return { text: '', refusal: `HTTP ${response.status}` }

  const text = await response.text()
  const trimmed = text.trimStart()

  if (trimmed.startsWith('{')) {
    const body = trimmed.slice(0, 200)
    if (/rate limit|25 requests/i.test(body)) {
      return {
        text,
        refusal: 'the daily free allowance is used up; it resets tomorrow',
        exhausted: true,
      }
    }
    if (trimmed === '{}' || trimmed === '{}\n') {
      return { text, refusal: 'the source returned an empty object, which usually means this endpoint is not on the free plan' }
    }
    return { text, refusal: `the source refused: ${body}` }
  }

  // The source sometimes renders its refusal message through the CSV
  // formatter, which spells it one character per cell:
  //   symbol,name,reportDate,...
  //   I,n,f,o,r,m,a,t,i,o,n
  // That is not a calendar, and a naive parse turns it into silence.
  const second = text.split(/\r?\n/)[1] ?? ''
  if (/^(?:.,){4}/.test(second) && second.replace(/,/g, '').length < 60) {
    const spelled = second.replace(/,/g, '')
    return {
      text,
      refusal: `the source answered with a message, not a calendar: ${spelled}`,
      exhausted: /information|rate limit|premium/i.test(spelled),
    }
  }

  return { text }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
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
