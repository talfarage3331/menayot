type Props = {
  open: boolean
  onToggle: () => void
}

/**
 * How to work the app, in five lines.
 *
 * It opens by itself on a device with nothing in it, folds away once there is
 * a portfolio, and the `?` in the header brings it back. Each step is one
 * sentence on purpose: a paragraph here is a paragraph nobody reads.
 */
export function Guide({ open, onToggle }: Props) {
  return (
    <section id="guide" className="rounded-2xl bg-card ring-1 ring-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="guide-body"
        className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-start"
      >
        <span className="text-lg" aria-hidden="true">
          💡
        </span>
        <span className="flex-1 text-sm font-semibold text-head">איך זה עובד</span>
        <span aria-hidden="true" className="text-muted">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div id="guide-body" className="flex flex-col gap-2.5 px-4 pb-4">
          <Step n="1" title="הוספת מניה">
            לחץ על הפלוס וחפש לפי שם או סימול.
          </Step>
          <Step n="2" title="גבולות מחיר">
            לחץ על הפס שמתחת לכל מניה, או על כפתורי האחוזים.
          </Step>
          <Step n="3" title="התקנה למסך הבית">
            אייפון: כפתור השיתוף, ואז "הוספה למסך הבית". אנדרואיד: התפריט בכרום,
            ואז "התקנת אפליקציה".
          </Step>
          <Step n="4" title="הפעלת התראות">
            פתח מהמסך הבית ולחץ "הפעלת התראות". לחיצה אחת.
          </Step>
          <Step n="5" title="מכשיר נוסף">
            קוד מתוך "סנכרון בין מכשירים".
          </Step>

          <p className="mt-1 border-t border-line pt-3 text-xs leading-relaxed text-muted">
            המחירים מתעדכנים לבד כל שתי דקות בשעות המסחר, וההתראה מגיעה תוך
            דקה-שתיים.
          </p>
          <p className="text-xs text-muted">
            גרסה <span dir="ltr">{__BUILD_DATE__}</span>
          </p>
        </div>
      )}
    </section>
  )
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span
        dir="ltr"
        aria-hidden="true"
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-line text-xs font-bold text-sub tabular-nums"
      >
        {n}
      </span>
      <p className="min-w-0 flex-1 text-sm leading-relaxed text-body">
        <span className="font-semibold text-head">{title}</span>
        {' — '}
        {children}
      </p>
    </div>
  )
}
