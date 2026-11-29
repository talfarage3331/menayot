type Props = {
  open: boolean
  onToggle: () => void
}

/**
 * The short version of how to work the app, inside the app.
 *
 * Everything here used to live only in a chat message, which is the one place
 * a person will not have when they are standing in front of the screen
 * wondering why no notification arrived. It opens by itself on a device with
 * nothing in it, and folds away once there is a portfolio to look at.
 */
export function Guide({ open, onToggle }: Props) {
  return (
    <section id="guide" className="rounded-2xl bg-ink-800 ring-1 ring-ink-700">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="guide-body"
        className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-start"
      >
        <span className="text-xl" aria-hidden="true">
          💡
        </span>
        <span className="flex-1 text-sm font-semibold text-slate-100">
          איך זה עובד
        </span>
        <span aria-hidden="true" className="text-slate-500">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div id="guide-body" className="flex flex-col gap-3 px-4 pb-4">
          <Step n="1" title="הוספת מניה">
            לחץ על הפלוס, וחפש לפי שם החברה או לפי הסימול. מלא כמה יחידות קנית
            ובאיזה מחיר. רוצה לעקוב בלי להחזיק? בחר "מעקב בלבד".
          </Step>

          <Step n="2" title="גבול תחתון ועליון">
            באותו חלון, למטה. ברגע שהמחיר חוצה גבול, מגיעה אליך התראה. אפשר
            למלא רק אחד מהם, ויש כפתורי אחוזים שממלאים בשבילך.
          </Step>

          <Step n="3" title="התקנה למסך הבית">
            באייפון: כפתור השיתוף בספארי, ואז "הוספה למסך הבית". באנדרואיד:
            תפריט שלוש הנקודות בכרום, ואז "התקנת אפליקציה".
          </Step>

          <Step n="4" title="הפעלת ההתראות">
            פתח את האפליקציה מהמסך הבית ולחץ "הפעלת התראות". לחיצה אחת, בלי
            להזין שום דבר. באייפון זה עובד רק אחרי ההתקנה למסך הבית.
          </Step>

          <Step n="5" title="מכשיר נוסף">
            "סנכרון בין מכשירים" ייצר לך קוד. הזן את אותו קוד במכשיר השני,
            והתיק עובר אליו.
          </Step>

          <p className="mt-1 border-t border-ink-700 pt-3 text-xs leading-relaxed text-slate-500">
            המחירים מתעדכנים לבד כל שתי דקות בשעות המסחר, והתראה מגיעה תוך
            דקה-שתיים מרגע החציה. התיק נשמר במכשיר שלך בלבד, אז כדאי לייצא
            גיבוי מדי פעם.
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
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-700 text-xs font-bold text-slate-200 tabular-nums"
      >
        {n}
      </span>
      <p className="min-w-0 flex-1 text-sm leading-relaxed text-slate-400">
        <span className="font-semibold text-slate-200">{title}</span>
        {' — '}
        {children}
      </p>
    </div>
  )
}
