/**
 * Finding any instrument by name, not only the ones in the catalogue.
 *
 * The catalogue is a few hundred symbols chosen in advance; the provider
 * knows tens of thousands — every Tel Aviv share and fund, ETFs on every
 * exchange, mutual funds, indices, currencies, crypto. Its symbol directory
 * answers a name with candidates, so "KSM" or "tachlit" or "S&P 500" finds
 * real tickers without anyone having to know them.
 */

const TIMEOUT_MS = 8_000
/** Answers for the same query are reused for this long in one isolate. */
const MEMO_MS = 10 * 60_000
const MEMO_MAX = 200

export type SearchHit = {
  symbol: string
  name: string
  exchange: string
  type: 'stock' | 'etf' | 'fund' | 'index' | 'crypto' | 'currency' | 'future'
}

const TYPES: Record<string, SearchHit['type']> = {
  EQUITY: 'stock',
  ETF: 'etf',
  MUTUALFUND: 'fund',
  INDEX: 'index',
  CRYPTOCURRENCY: 'crypto',
  CURRENCY: 'currency',
  FUTURE: 'future',
}

const memo = new Map<string, { at: number; hits: SearchHit[] }>()

/**
 * Hebrew words people actually type, in the provider's terms. The directory
 * only understands English, and an Israeli investor thinks "קסם אס אנד פי",
 * not "KSM S&P 500". Fund houses first, then the indices and asset words
 * that name what a fund holds.
 */
const HEBREW: Array<[RegExp, string]> = [
  [/קסם/g, 'KSM'],
  [/תכלית/g, 'tachlit'],
  [/הראל/g, 'harel'],
  [/מגדל|אם\s*טי\s*אף/g, 'MTF'],
  [/פסגות|אי\.?\s*בי\.?\s*אי/g, 'psagot'],
  [/מור/g, 'more'],
  [/אינווסקו/g, 'invesco'],
  [/איישרס|אישרס/g, 'ishares'],
  [/ואנגארד|ונגארד/g, 'vanguard'],
  [/אס\s*אנד\s*פי|אס\s*&\s*פי|s\s*&\s*p/gi, 'S&P'],
  [/נאסד"?ק|נאסדק/g, 'Nasdaq'],
  [/ת["\u05f4]?א/g, 'TA'],
  [/בנקים/g, 'banks'],
  [/אג["\u05f4]?ח/g, 'bond'],
  [/זהב/g, 'gold'],
  [/ביטקוין/g, 'bitcoin'],
  [/נפט/g, 'oil'],
  [/סל/g, ''],
  // The world's best-known companies, for people who type them in Hebrew.
  [/טויוטה/g, 'toyota'],
  [/סמסונג/g, 'samsung'],
  [/טנסנט/g, 'tencent'],
  [/עליבאבא|אליבאבא/g, 'alibaba'],
  [/נסטלה/g, 'nestle'],
  [/סוני/g, 'sony'],
  [/הונדה/g, 'honda'],
  [/נינטנדו/g, 'nintendo'],
  [/טיוואן סמיקונדקטור|טי\s*אס\s*אם\s*סי/g, 'TSMC'],
  [/פולקסווגן/g, 'volkswagen'],
  [/מרצדס/g, 'mercedes'],
  [/ב\.?מ\.?וו|במוו/g, 'BMW'],
  [/פורשה/g, 'porsche'],
  [/פרארי/g, 'ferrari'],
  [/אדידס/g, 'adidas'],
  [/לואי ויטון|ל\.?ו\.?מ\.?ה/g, 'LVMH'],
  [/נובו נורדיסק/g, 'novo nordisk'],
  [/שופיפיי/g, 'shopify'],
  [/רולס רויס/g, 'rolls royce'],
  [/של(?=\s|$)/g, 'shell'],
  [/סאפ/g, 'SAP'],
  [/אנבידיה/g, 'nvidia'],
  [/אפל/g, 'apple'],
  [/טסלה/g, 'tesla'],
  [/מיקרוסופט/g, 'microsoft'],
  [/אמזון/g, 'amazon'],
  [/גוגל/g, 'google'],
  [/ניקיי/g, 'nikkei'],
  [/דאקס/g, 'DAX'],
  [/פוטסי/g, 'FTSE'],
]

/** Israeli fund managers, as they appear first in a translated query. */
const FUND_HOUSES = new Set(['ksm', 'tachlit', 'harel', 'mtf', 'psagot', 'more', 'ishares', 'invesco', 'vanguard'])

/** "TA-35" and "TA 35" are the same thing to the person typing. */
function loosen(text: string): string {
  return text.toLowerCase().replace(/[-_/]/g, ' ').replace(/\s+/g, ' ')
}

function toEnglish(query: string): string {
  let text = query
  for (const [pattern, replacement] of HEBREW) text = text.replace(pattern, ` ${replacement} `)
  // The provider answers any Hebrew with HTTP 400, so whatever was not
  // translated is dropped. A query that was only unknown Hebrew becomes empty
  // and asks nothing; the app's own Hebrew names still find it locally.
  text = text.replace(/[\u0590-\u05ff"'\u05f3\u05f4]+/g, ' ')
  return text.replace(/\s+/g, ' ').trim()
}

export async function searchInstruments(
  query: string,
  isSymbol: (symbol: string) => boolean,
): Promise<SearchHit[]> {
  const english = toEnglish(query)
  const key = english.toLowerCase()
  const cached = memo.get(key)
  if (cached && Date.now() - cached.at < MEMO_MS) return cached.hits

  const words = key.split(' ').filter(Boolean)
  if (words.length === 0) return []
  const direct = await directory(english, 12, isSymbol)

  // The directory matches names loosely and fails on whole phrases: "KSM
  // S&P 500" can come back empty while "KSM" lists dozens of KSM funds. So a
  // phrase that opens with a fund house, or that came back thin, is asked
  // again by its first word, widely, and the rest of the words are matched
  // against the names here. Those matches are the precise ones and lead.
  let precise: SearchHit[] = []
  if (words.length > 1 && (FUND_HOUSES.has(words[0]) || direct.length < 3)) {
    const wide = await directory(words[0], 50, isSymbol)
    const rest = words.slice(1).map(loosen)
    precise = wide.filter((hit) => {
      const name = loosen(`${hit.name} ${hit.symbol}`)
      return rest.every((word) => name.includes(word))
    })
  }

  const seen = new Set(precise.map((hit) => hit.symbol))
  let hits = [...precise, ...direct.filter((hit) => !seen.has(hit.symbol))]
  hits.sort((a, b) => rank(a) - rank(b))
  hits = hits.slice(0, 15)

  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value as string)
  memo.set(key, { at: Date.now(), hits })
  return hits
}

/**
 * Tel Aviv first, then US listings, then the indices, rates and coins this
 * app prices; listings elsewhere last. A São Paulo fund named after Teva is a
 * real instrument, but not the one an Israeli investor typing "teva" wants.
 */
function rank(hit: SearchHit): number {
  if (hit.symbol.endsWith('.TA')) return 0
  if (!hit.symbol.includes('.') && !hit.symbol.includes('=') && !hit.symbol.startsWith('^')) {
    return hit.type === 'crypto' ? 2 : 1
  }
  if (hit.type === 'index' || hit.type === 'currency' || hit.type === 'future') return 2
  return 3
}

/**
 * Funds carry their manager's legal name first — "KSM Mutual Funds Ltd. -
 * KSM ETF (4D) S&P 500" — which is noise on a phone. Keep what names the fund.
 */
function cleanName(name: string): string {
  const parts = name.split(/\s+-\s*/)
  return (parts.length > 1 ? parts.slice(1).join(' - ') : name).trim()
}

async function directory(
  query: string,
  count: number,
  isSymbol: (symbol: string) => boolean,
): Promise<SearchHit[]> {
  if (!query) return []
  const url =
    'https://query1.finance.yahoo.com/v1/finance/search' +
    `?q=${encodeURIComponent(query)}&quotesCount=${count}&newsCount=0&listsCount=0`
  const response = await fetch(url, {
    headers: { 'user-agent': 'menayot-worker (+https://github.com/talfarage3331/menayot)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`search HTTP ${response.status}`)

  const body = (await response.json()) as {
    quotes?: Array<Record<string, unknown>>
  }

  const hits: SearchHit[] = []
  for (const item of body.quotes ?? []) {
    const symbol = typeof item.symbol === 'string' ? item.symbol.toUpperCase() : ''
    const type = TYPES[String(item.quoteType ?? '')]
    if (!type || !isSymbol(symbol)) continue
    hits.push({
      symbol,
      name: cleanName(
        (typeof item.longname === 'string' && item.longname) ||
          (typeof item.shortname === 'string' && item.shortname) ||
          symbol,
      ),
      exchange:
        (typeof item.exchDisp === 'string' && item.exchDisp) ||
        (typeof item.exchange === 'string' && item.exchange) ||
        '',
      type,
    })
  }

  return hits
}
