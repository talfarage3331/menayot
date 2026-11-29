import { useState } from 'react'

type Props = {
  icon: string
  title: string
  /** One short line, shown on the closed header so it needs no opening. */
  status?: string
  defaultOpen?: boolean
  children: React.ReactNode
}

/**
 * A section that stays shut until it is wanted.
 *
 * Sync, backup and the guide are each a block of explanation that matters
 * once and then sits on the main screen forever, pushing the holdings — the
 * reason anyone opened the app — off the bottom. Closed, each is one line.
 */
export function Panel({ icon, title, status, defaultOpen = false, children }: Props) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section className="rounded-2xl bg-card ring-1 ring-line">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-start"
      >
        <span className="text-lg" aria-hidden="true">
          {icon}
        </span>
        <span className="flex-1 text-sm font-semibold text-head">{title}</span>
        {status && !open && (
          <span dir="auto" className="truncate text-xs text-muted">
            {status}
          </span>
        )}
        <span aria-hidden="true" className="text-muted">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  )
}
