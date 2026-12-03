/**
 * Hebrew names, so "לאומי" finds Bank Leumi and a Tel Aviv holding reads in
 * the language its owner thinks of it in.
 *
 * Tel Aviv listings are shown by these names; the price feed only knows them
 * in English. US names are here for search only — Apple stays "Apple Inc." on
 * screen, but typing "אפל" should still find it.
 */
const TEL_AVIV: Record<string, string> = {
  'TEVA.TA': 'טבע',
  'LUMI.TA': 'לאומי',
  'POLI.TA': 'הפועלים',
  'DSCT.TA': 'דיסקונט',
  'MZTF.TA': 'מזרחי טפחות',
  'FIBI.TA': 'הבינלאומי',
  'ESLT.TA': 'אלביט מערכות',
  'NICE.TA': 'נייס',
  'ICL.TA': 'כיל',
  'BEZQ.TA': 'בזק',
  'AZRG.TA': 'עזריאלי',
  'NVMI.TA': 'נובה',
  'TSEM.TA': 'טאואר',
  'HARL.TA': 'הראל',
  'PHOE.TA': 'הפניקס',
  'CLIS.TA': 'כלל ביטוח',
  'ORA.TA': 'אורמת',
  'DLEKG.TA': 'קבוצת דלק',
  'ENLT.TA': 'אנלייט',
  'ENRG.TA': 'אנרג׳יקס',
  'SAE.TA': 'שופרסל',
  'STRS.TA': 'שטראוס',
  'OPCE.TA': 'או.פי.סי',
  'NWMD.TA': 'ניו-מד',
  'BIG.TA': 'ביג',
  'AMOT.TA': 'אמות',
  'ALHE.TA': 'אלוני חץ',
  'MLSR.TA': 'מליסרון',
  'MVNE.TA': 'מבנה',
  'CAMT.TA': 'קמטק',
  'ISCD.TA': 'ישראכרט',
  'ILCO.TA': 'החברה לישראל',
  'ELAL.TA': 'אל על',
  'MMHD.TA': 'מנורה מבטחים',
  'ARPT.TA': 'איירפורט סיטי',
  'FOX.TA': 'פוקס',
  'ELTR.TA': 'אלקטרה',
  'CEL.TA': 'סלקום',
  'PTNR.TA': 'פרטנר',
  'SPEN.TA': 'שפיר הנדסה',
  'ELCO.TA': 'אלקו',
  'MGDL.TA': 'מגדל',
  'TA35.TA': 'מדד ת״א 35',
  'TA90.TA': 'מדד ת״א 90',
}

const SEARCH_ONLY: Record<string, string> = {
  AAPL: 'אפל',
  MSFT: 'מיקרוסופט',
  NVDA: 'אנבידיה',
  TSLA: 'טסלה',
  AMZN: 'אמזון',
  GOOGL: 'גוגל אלפבית',
  META: 'מטא פייסבוק',
  NFLX: 'נטפליקס',
  AMD: 'אי אם די',
  INTC: 'אינטל',
  TEVA: 'טבע',
  NICE: 'נייס',
  CHKP: 'צ׳ק פוינט',
  WIX: 'וויקס',
  MNDY: 'מאנדיי',
  ESLT: 'אלביט',
  ICL: 'כיל',
  SPY: 'אס אנד פי 500',
  VOO: 'אס אנד פי 500',
  QQQ: 'נאסדק 100',
  '^GSPC': 'מדד אס אנד פי 500',
  '^IXIC': 'מדד נאסדק',
  'ILS=X': 'דולר שקל',
  'BTC-USD': 'ביטקוין',
  'ETH-USD': 'את׳ריום',
  'GC=F': 'זהב',
  'CL=F': 'נפט',
}

/** The name to show: Hebrew for a Tel Aviv listing, else the feed's. */
export function displayName(symbol: string, feedName: string): string {
  return TEL_AVIV[symbol] ?? feedName
}

/** Every Hebrew name a symbol answers to in search. */
export function hebrewAliases(symbol: string): string {
  return [TEL_AVIV[symbol], SEARCH_ONLY[symbol]].filter(Boolean).join(' ')
}
