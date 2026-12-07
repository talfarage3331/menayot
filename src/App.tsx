import { useEffect, useMemo, useState } from 'react'
import type { Holding, HoldingDraft } from './types'
import { usePortfolio } from './hooks/usePortfolio'
import { useQuotes } from './hooks/useQuotes'
import { useLiveQuotes } from './hooks/useLiveQuotes'
import { useEarnings } from './hooks/useEarnings'
import { useAlerts } from './hooks/useAlerts'
import { useTracking } from './hooks/useTracking'
import { statsForPortfolio } from './lib/portfolio'
import { Header } from './components/Header'
import { SummaryCard } from './components/SummaryCard'
import { HoldingList } from './components/HoldingList'
import { UpcomingEarnings } from './components/UpcomingEarnings'
import { Allocation } from './components/Allocation'
import { HoldingDetail } from './components/HoldingDetail'
import { HoldingForm } from './components/HoldingForm'
import { EmptyState } from './components/EmptyState'
import { InstallHint } from './components/InstallHint'
import { PushSetup } from './components/PushSetup'
import { AlertBanner } from './components/AlertBanner'
import { BackupPanel } from './components/BackupPanel'
import { SyncPanel } from './components/SyncPanel'
import { Guide } from './components/Guide'
import { AlertSheet } from './components/AlertSheet'
import { priceFor } from './lib/quotes'
import { currencyOf, ratesFor } from './lib/currency'
import { mergeByTradeTime } from './lib/quotes'
import { displayName } from './lib/names'

/**
 * What is open on top of the list: nothing, the detail view for a position,
 * the form for a new one, or the form editing an existing one.
 */
type Sheet =
  | { kind: 'closed' }
  | { kind: 'detail'; holding: Holding }
  | { kind: 'new' }
  | { kind: 'edit'; holding: Holding }
  | { kind: 'alerts'; holding: Holding }

export default function App() {
  const portfolio = usePortfolio()
  const feed = useQuotes()
  // Near-live prices for this device's own holdings, laid over the
  // two-minute snapshot. Everything on screen and the in-app alerts read the
  // merged set, so what someone is watching is as fresh as it can be.
  // Every currency held other than dollars needs its rate for the total;
  // they are fetched live and followed like any holding.
  const rates = ratesFor(portfolio.holdings, feed.quotes)
  const live = useLiveQuotes(portfolio.holdings, rates)
  const quotes = useMemo(() => mergeByTradeTime(feed.quotes, live.quotes), [feed.quotes, live.quotes])
  const updatedAt =
    live.at && (!feed.updatedAt || live.at > feed.updatedAt) && Object.keys(live.quotes).length > 0
      ? live.at
      : feed.updatedAt
  const { earnings } = useEarnings()
  const alerts = useAlerts(portfolio.holdings, quotes)
  // Anything held but missing from the feed gets asked about, so a symbol
  // outside the catalogue starts carrying a live price by itself.
  useTracking(portfolio.holdings, feed.quotes, feed.refresh, rates)
  const [sheet, setSheet] = useState<Sheet>({ kind: 'closed' })
  // Open on a device with nothing in it, which is exactly when the steps are
  // wanted, and folded away once there is a portfolio to look at instead.
  const [guideOpen, setGuideOpen] = useState(() => portfolio.holdings.length === 0)

  const stats = useMemo(
    () => statsForPortfolio(portfolio.holdings, quotes),
    [portfolio.holdings, quotes],
  )

  // Watch-only entries own nothing, so they are listed apart from the
  // portfolio and left out of its totals.
  const owned = portfolio.holdings.filter((holding) => holding.quantity > 0)
  const watched = portfolio.holdings.filter((holding) => holding.quantity === 0)

  // Once quotes arrive they carry company names, so positions added as a bare
  // ticker fill themselves in.
  const { adoptNames } = portfolio
  useEffect(() => {
    const names: Record<string, string> = {}
    for (const [symbol, quote] of Object.entries(feed.quotes)) {
      // A Tel Aviv listing takes its Hebrew name; the feed only has English.
      if (quote.name) names[symbol] = displayName(symbol, quote.name)
    }
    if (Object.keys(names).length > 0) adoptNames(names)
  }, [feed.quotes, adoptNames])

  const handleSave = (draft: HoldingDraft) => {
    if (sheet.kind === 'edit') {
      portfolio.updateHolding(sheet.holding.id, draft)
    } else {
      portfolio.addHolding(draft)
    }
    setSheet({ kind: 'closed' })
  }

  const handleDelete = () => {
    if (sheet.kind !== 'edit') return
    portfolio.removeHolding(sheet.holding.id)
    setSheet({ kind: 'closed' })
  }

  const hasAnything = portfolio.holdings.length > 0
  const openDetail = (holding: Holding) => setSheet({ kind: 'detail', holding })
  const openAlerts = (holding: Holding) => setSheet({ kind: 'alerts', holding })

  return (
    <div className="min-h-dvh bg-paper">
      <div className="mx-auto w-full max-w-md px-4 pb-28 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Header
          updatedAt={updatedAt}
          isLoading={feed.isLoading}
          error={feed.error}
          onRefresh={feed.refresh}
          onHelp={() => {
            setGuideOpen(true)
            // The guide sits below the list, so opening it from the header has
            // to bring it into view or the tap looks like it did nothing.
            requestAnimationFrame(() => {
              document.getElementById('guide')?.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
              })
            })
          }}
        />

        <main className="flex flex-col gap-6">
          <AlertBanner breaches={alerts.recent} onDismiss={alerts.dismiss} />

          {hasAnything ? (
            <>
              {owned.length > 0 && <SummaryCard stats={stats} />}

              <HoldingList
                title="האחזקות שלי"
                showCount
                holdings={owned}
                quotes={quotes}
                earnings={earnings}
                onSelect={openDetail}
                onEditAlerts={openAlerts}
              />

              <HoldingList
                title="במעקב"
                showCount
                holdings={watched}
                quotes={quotes}
                earnings={earnings}
                onSelect={openDetail}
                onEditAlerts={openAlerts}
              />

              <UpcomingEarnings
                holdings={portfolio.holdings}
                earnings={earnings}
                onSelect={openDetail}
              />

              {owned.length > 0 && <Allocation stats={stats} />}

              <PushSetup holdings={portfolio.holdings} />
            </>
          ) : (
            <EmptyState onAdd={() => setSheet({ kind: 'new' })} />
          )}

          {/*
            Shown whether or not anything is held. A fresh device is exactly
            when someone needs to enter a sync code or restore a backup, and
            hiding these behind "has holdings" put them out of reach at the
            only moment they matter.
          */}
          <Guide open={guideOpen} onToggle={() => setGuideOpen((open) => !open)} />

          <SyncPanel holdings={portfolio.holdings} onReplace={portfolio.replaceHoldings} />
          <BackupPanel holdings={portfolio.holdings} onRestore={portfolio.replaceHoldings} />

          <InstallHint />
        </main>
      </div>

      {hasAnything && (
        <button
          type="button"
          onClick={() => setSheet({ kind: 'new' })}
          aria-label="הוספת מניה"
          className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] end-4 h-14 w-14 rounded-full bg-up text-3xl font-light text-white shadow-lg shadow-slate-900/20"
        >
          +
        </button>
      )}

      {sheet.kind === 'detail' && (
        <HoldingDetail
          key={sheet.holding.id}
          holding={sheet.holding}
          quotes={quotes}
          earnings={earnings[sheet.holding.symbol]}
          onEdit={() => setSheet({ kind: 'edit', holding: sheet.holding })}
          onClose={() => setSheet({ kind: 'closed' })}
        />
      )}

      {sheet.kind === 'alerts' && (
        <AlertSheet
          key={sheet.holding.id}
          holding={sheet.holding}
          price={priceFor(sheet.holding, quotes)}
          currency={currencyOf(sheet.holding, quotes)}
          onSave={(alertLow, alertHigh) => {
            portfolio.updateHolding(sheet.holding.id, { ...sheet.holding, alertLow, alertHigh })
            setSheet({ kind: 'closed' })
          }}
          onClose={() => setSheet({ kind: 'closed' })}
        />
      )}

      {(sheet.kind === 'new' || sheet.kind === 'edit') && (
        <HoldingForm
          key={sheet.kind === 'edit' ? sheet.holding.id : 'new'}
          holding={sheet.kind === 'edit' ? sheet.holding : null}
          quotes={quotes}
          onTracked={feed.refresh}
          onSave={handleSave}
          onDelete={sheet.kind === 'edit' ? handleDelete : null}
          onClose={() => setSheet({ kind: 'closed' })}
        />
      )}
    </div>
  )
}
