type Props = {
  onAdd: () => void
}

/** What a first-time visitor sees before anything is in the portfolio. */
export function EmptyState({ onAdd }: Props) {
  return (
    <section className="rounded-2xl border border-dashed border-line-strong px-6 py-12 text-center">
      <p className="text-4xl" aria-hidden="true">📈</p>
      <h2 className="mt-3 text-lg font-bold text-head">התיק שלך עדיין ריק</h2>
      <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-body">
        הוסף את המניה הראשונה שלך — כמה יחידות קנית ובאיזה מחיר. המחירים
        מתעדכנים לבד, ואפשר להגדיר גבול עליון ותחתון שיתריעו לך.
      </p>
      <button
        type="button"
        onClick={onAdd}
        className="mt-5 h-12 rounded-xl bg-up px-6 font-bold text-white"
      >
        הוספת מניה ראשונה
      </button>

      <p className="mx-auto mt-5 max-w-xs text-xs leading-relaxed text-muted">
        התיק נשמר במכשיר שלך בלבד ולא נשלח לשום מקום. אפשר לעקוב גם אחרי מניה
        שאתה לא מחזיק, רק בשביל ההתראות.
      </p>
    </section>
  )
}
