import { formatAge } from '../lib/money'

type Props = {
  updatedAt: string | null
  isLoading: boolean
  error: string | null
  onRefresh: () => void
  onHelp: () => void
}

/** App title plus the state of the price feed. */
export function Header({ updatedAt, isLoading, error, onRefresh, onHelp }: Props) {
  return (
    <header className="flex items-center justify-between gap-3 pt-2 pb-5">
      <div className="flex items-center gap-2.5">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-9 w-9" />
        <div>
          <h1 className="text-lg font-bold leading-tight text-head">מניות</h1>
          <p className="text-xs leading-tight text-body">מעקב תיק השקעות</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onHelp}
        aria-label="איך זה עובד"
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-card text-sm font-bold text-body ring-1 ring-line transition-colors hover:bg-paper"
      >
        <span aria-hidden="true">?</span>
      </button>

      <button
        type="button"
        onClick={onRefresh}
        disabled={isLoading}
        className="flex min-h-11 items-center gap-2 rounded-xl bg-card px-3 text-xs ring-1 ring-line transition-colors hover:bg-paper disabled:opacity-60"
      >
        <span className={isLoading ? 'animate-spin' : ''} aria-hidden="true">
          ⟳
        </span>
        <span className={error ? 'text-down' : 'text-body'}>
          {/*
            On a cold start there is nothing to be stale yet, and "לא עודכן"
            reads like a failure. Say what is actually happening instead.
          */}
          {error ?? (isLoading && !updatedAt ? 'טוען מחירים' : formatAge(updatedAt))}
        </span>
      </button>
      </div>
    </header>
  )
}
