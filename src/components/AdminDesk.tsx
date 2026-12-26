import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Effect } from "effect"
import {
  Badge,
  Button,
  Card,
  Checkbox,
  cn,
  CommodityArt,
  Comparison,
  FieldInput,
  FieldSelect,
  PriceAmount,
  SectionHeader,
  SegmentedControl,
  StatusMessage,
  hasCommodityArt,
  selectedDetailRowClass,
  tableClass,
  tdClass,
  thClass,
  type Relation,
} from "@monitor-pangan/ui"
import { COMMODITIES } from "#/data/catalog.ts"
import { formatHealthTime } from "#/data/health-copy.ts"
import {
  fetchAdminPhotoUrl,
  fetchQueue,
  fetchReviewed,
  LaporanClientError,
  type ReviewedDecision,
} from "#/data/laporan-client.ts"
import {
  ADMIN_EMPTY_COPY,
  evidenceLabel,
  NO_PIHPS_HINT,
  outletLabel,
  type AdminPendingItem,
  type AdminReviewedItem,
  type DecideBody,
  type Evidence,
} from "#/data/laporan.ts"
import { createDecisionController, DECISION_FAILURE_COPY, type DecisionFeedback } from "./admin-decision.ts"
import {
  bulkLock,
  bulkOutcomeLabel,
  isRetryable,
  REJECT_NOTE_MAX,
  retryTargets,
  validRejectNote,
  type BulkAction,
  type BulkRun,
  type BulkRunner,
  type BulkTarget,
} from "./admin-bulk.ts"
import { loadProvinces } from "#/data/geo.ts"
import { placeByCode } from "#/data/places.ts"
import { formatDateShort, formatPct, formatPrice, formatRupiah } from "#/lib/format.ts"
import { PENDING_PHOTO_EXPIRED_BODY, PENDING_PHOTO_EXPIRED_TITLE } from "./admin-copy.ts"

type RequestStatus = "loading" | "ready" | "error"
type View = "pending" | ReviewedDecision

type AdminDeskProps = {
  /** Called when the Worker answers 401: the session expired or was revoked. */
  onSessionExpired: () => void
  /** Batch state owned by the route, so a session-ended result survives this desk. */
  runner: BulkRunner
}

const provinces = new Map(loadProvinces().map((province) => [province.code, province.name]))
const commodityOf = (id: string) => COMMODITIES.find((entry) => entry.id === id)
const priceText = (commodityId: string, price: number) => formatPrice(price, commodityOf(commodityId)?.unit ?? "kg")
const reportTitle = (commodityId: string, price: number) =>
  `${commodityOf(commodityId)?.name ?? commodityId} ${priceText(commodityId, price)}`
const placeText = (placeCode: string) => {
  const province = provinces.get(placeCode.slice(0, 2))
  const place = placeByCode(placeCode)?.name ?? placeCode
  return province == null ? place : `${place}, ${province}`
}

const pihpsChange = (item: AdminPendingItem): number | null =>
  item.pihpsPrice == null ? null : ((item.price - item.pihpsPrice) / item.pihpsPrice) * 100

/** The report against PIHPS on the same day is a level difference, not a change over time. */
const pihpsRelation = (change: number): Relation => (Math.abs(change) < 0.5 ? "equal" : change > 0 ? "above" : "below")
const signedPct = (change: number) => formatPct(Math.abs(change) < 0.5 ? 0 : change)

/** Card heading for one report: illustration, name and the reported amount in the market price face. */
function ReportHeading({ commodityId, price }: { commodityId: string; price: number }) {
  return (
    <CommodityName commodityId={commodityId}>
      <span className="block font-bold">{commodityOf(commodityId)?.name ?? commodityId}</span>
      <PriceAmount size="compact" amount={formatRupiah(price)} unit={commodityOf(commodityId)?.unit ?? "kg"} />
    </CommodityName>
  )
}

/** PIHPS sentence for a card, colored like every other comparison against a reference. */
function PihpsComparisonText({ item }: { item: AdminPendingItem }) {
  const change = pihpsChange(item)
  if (change == null) return <p className="text-sm text-slate">{pihpsComparison(item)}</p>
  return (
    <p className="text-sm">
      <Comparison relation={pihpsRelation(change)}>{pihpsComparison(item)}</Comparison>
    </p>
  )
}

/** Commodity name with its market illustration when one exists; the name is always text. */
function CommodityName({
  commodityId,
  children,
  className,
}: {
  commodityId: string
  children: ReactNode
  className?: string
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {hasCommodityArt(commodityId) ? <CommodityArt commodityId={commodityId} className="w-10" /> : null}
      <span className="min-w-0">{children}</span>
    </span>
  )
}

/** Report price against the PIHPS official price for the same day, commodity and province. */
function pihpsComparison(item: AdminPendingItem): string {
  const change = pihpsChange(item)
  if (item.pihpsPrice == null || change == null) return NO_PIHPS_HINT
  const official = priceText(item.commodityId, item.pihpsPrice)
  if (Math.abs(change) < 0.5) return `PIHPS ${official}, setara`
  return `PIHPS ${official}, laporan ${formatPct(Math.abs(change))} ${change > 0 ? "lebih tinggi" : "lebih rendah"}`
}

// The table needs about 1,110px for every column with the longest catalog names; below this the list keeps each report's name beside its actions.
const WIDE = "(min-width: 1200px)"
const subscribeWide = (notify: () => void) => {
  const query = window.matchMedia(WIDE)
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}
/** Desktop gets the comparison table; narrow screens get stacked rows. Admin renders client-only. */
const useWide = () =>
  useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  )

/** Evidence is shown on every decided row; a decision that recorded none says so. */
export function decisionText(row: AdminReviewedItem): string {
  const when =
    row.reviewedAt == null ? "Waktu keputusan tidak tercatat" : `Diputuskan ${formatHealthTime(row.reviewedAt)}`
  return `${when} · ${row.evidence == null ? "Bukti tidak dicatat" : `Bukti: ${evidenceLabel(row.evidence)}`}`
}

/** Moderation desk: pending queue with bulk decisions, and decided history. Rendered only with a valid session. */
export function AdminDesk({ onSessionExpired: onReject, runner }: AdminDeskProps) {
  const [view, setView] = useState<View>("pending")
  const [items, setItems] = useState<readonly AdminPendingItem[] | null>(null)
  const [reviewed, setReviewed] = useState<readonly AdminReviewedItem[]>([])
  const [reviewedCursor, setReviewedCursor] = useState<string | null>(null)
  const [pendingStatus, setPendingStatus] = useState<RequestStatus>("loading")
  const [reviewedRequest, setReviewedRequest] = useState<{ status: RequestStatus; cursor: string | null }>({
    status: "loading",
    cursor: null,
  })
  const [evidence, setEvidence] = useState<Readonly<Record<string, Evidence>>>({})
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const { bulk, labels } = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot)
  const setBulk = runner.set
  const [bulkNote, setBulkNote] = useState("")
  const pendingGen = useRef(0)
  const reviewedGen = useRef(0)
  // Decisions settle after the moderator may have switched filters; reloads follow the filter on screen now.
  const viewRef = useRef<View>("pending")
  const wide = useWide()
  const controller = useMemo(() => createDecisionController(), [])
  const { inflight, feedback } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  )

  const reload = () => {
    const generation = ++pendingGen.current
    setPendingStatus("loading")
    void Effect.runPromise(
      fetchQueue().pipe(
        Effect.match({
          onFailure: (failure) => {
            if (pendingGen.current !== generation) return
            if (failure instanceof LaporanClientError && failure.status === 401) onReject()
            else setPendingStatus("error")
          },
          onSuccess: (queue) => {
            if (pendingGen.current !== generation) return
            setItems(queue.items)
            // A selection can only name reports that are still visible and pending.
            const visible = new Set(queue.items.map((item) => item.id))
            setSelected((current) => new Set([...current].filter((id) => visible.has(id))))
            setPendingStatus("ready")
          },
        }),
      ),
    )
  }

  useEffect(() => {
    reload()
    return () => {
      pendingGen.current += 1
      reviewedGen.current += 1
      controller.invalidate()
    }
  }, [])

  const loadReviewed = (cursor: string | null, outcome: ReviewedDecision) => {
    const generation = ++reviewedGen.current
    setReviewedRequest({ status: "loading", cursor })
    if (cursor == null) setReviewed([])
    void Effect.runPromise(
      fetchReviewed(outcome, cursor).pipe(
        Effect.match({
          onFailure: (failure) => {
            if (reviewedGen.current !== generation) return
            if (failure instanceof LaporanClientError && failure.status === 401) onReject()
            else setReviewedRequest({ status: "error", cursor })
          },
          onSuccess: (page) => {
            if (reviewedGen.current !== generation) return
            setReviewed((current) =>
              cursor == null
                ? page.rows
                : [...current, ...page.rows.filter((row) => !current.some((item) => item.id === row.id))],
            )
            setReviewedCursor(page.nextCursor)
            setReviewedRequest({ status: "ready", cursor })
          },
        }),
      ),
    )
  }

  const { locked } = bulkLock(bulk)
  const decidePending = (body: DecideBody) => {
    void Effect.runPromise(controller.decide({ scope: "pending", body, onReject, reload }))
  }
  const reloadCurrentHistory = () => {
    const current = viewRef.current
    if (current !== "pending") loadReviewed(null, current)
  }
  const decideHistory = (body: DecideBody) => {
    void Effect.runPromise(controller.decide({ scope: "reviewed", body, onReject, reload: reloadCurrentHistory }))
  }

  const visibleItems = items ?? []
  const selectedItems = visibleItems.filter((item) => selected.has(item.id))
  const allSelected = visibleItems.length > 0 && selectedItems.length === visibleItems.length
  const evidenceFor = (id: string): Evidence => evidence[id] ?? "none"
  const toggleSelected = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const startConfirm = (action: BulkAction) => {
    if (locked) return
    runner.addLabels(
      Object.fromEntries(
        selectedItems.map((item) => [
          item.id,
          `${reportTitle(item.commodityId, item.price)} · ${placeText(item.placeCode)}`,
        ]),
      ),
    )
    setBulk({
      phase: "confirm",
      action,
      targets: selectedItems.map((item) => ({ id: item.id, evidence: evidenceFor(item.id) })),
    })
  }

  const execute = (action: BulkAction, targets: readonly BulkTarget[]) => {
    void Effect.runPromise(runner.run(action, targets)).then((run) => {
      if (run == null || runner.getSnapshot().stopped) return
      if (run.sessionExpired) return onReject()
      const settled = new Set(
        run.results
          .filter((result) => !isRetryable(result.outcome) && result.outcome !== "skipped")
          .map((result) => result.id),
      )
      setSelected((current) => new Set([...current].filter((id) => !settled.has(id))))
      reload()
    })
  }

  return (
    <section className="flex flex-col gap-3">
      <SegmentedControl
        label="Tampilan laporan"
        options={
          [
            {
              value: "pending",
              label: pendingStatus === "ready" && items != null ? `Menunggu (${items.length})` : "Menunggu",
            },
            { value: "reviewed", label: "Diterima" },
            { value: "rejected", label: "Ditolak" },
          ] as const
        }
        value={view}
        disabled={locked}
        onChange={(next) => {
          if (locked) return
          viewRef.current = next
          setView(next)
          if (next !== "pending") loadReviewed(null, next)
        }}
      />
      {feedback != null && (feedback.scope === "pending" ? view === "pending" : view !== "pending") ? (
        <DecisionFeedbackMessage
          feedback={feedback}
          onReload={feedback.scope === "pending" ? reload : reloadCurrentHistory}
        />
      ) : null}

      {view === "pending" ? (
        <>
          <SectionHeader
            title="Menunggu"
            description={
              pendingStatus === "ready" && items != null && items[0] != null
                ? `Terlama dikirim ${formatHealthTime(items[0].submittedAt)}`
                : undefined
            }
          />
          {bulk.phase === "done" ? (
            <BulkResults
              run={bulk.run}
              action={bulk.action}
              labels={labels}
              onRetry={() => {
                const retry = retryTargets(bulk.run.results, bulk.targets)
                if (retry.length > 0) execute(bulk.action, retry)
              }}
              signInRequired={false}
              onSignIn={onReject}
              onClose={() => setBulk({ phase: "idle" })}
            />
          ) : null}
          {bulk.phase === "confirm" || bulk.phase === "running" ? (
            <BulkConfirm
              action={bulk.action}
              targets={bulk.targets}
              labels={labels}
              running={bulk.phase === "running"}
              onConfirm={() => execute(bulk.action, bulk.targets)}
              onCancel={() => setBulk({ phase: "idle" })}
            />
          ) : null}
          {pendingStatus === "loading" && items == null ? (
            <StatusMessage tone="loading" title="Memuat antrean…" />
          ) : null}
          {pendingStatus === "error" ? (
            <StatusMessage
              tone="error"
              title="Antrean tidak bisa dimuat."
              action={<Button onClick={reload}>Coba lagi</Button>}
            />
          ) : null}
          {pendingStatus === "ready" && visibleItems.length === 0 ? (
            <StatusMessage tone="empty" title={ADMIN_EMPTY_COPY} />
          ) : null}
          {visibleItems.length > 0 && pendingStatus !== "error" ? (
            <>
              <BulkBar
                total={visibleItems.length}
                count={selectedItems.length}
                allSelected={allSelected}
                disabled={locked}
                askingReason={bulk.phase === "reason"}
                note={bulkNote}
                onNote={setBulkNote}
                onToggleAll={() => setSelected(allSelected ? new Set() : new Set(visibleItems.map((item) => item.id)))}
                onClear={() => setSelected(new Set())}
                onApprove={() => startConfirm({ kind: "approve" })}
                onAskReason={() => setBulk({ phase: "reason" })}
                onCancelReason={() => setBulk({ phase: "idle" })}
                onReject={() => {
                  const note = validRejectNote(bulkNote)
                  if (note != null) startConfirm({ kind: "reject", note })
                }}
              />
              {wide ? (
                <PendingTable
                  items={visibleItems}
                  evidenceFor={evidenceFor}
                  onEvidence={(id, next) => setEvidence((current) => ({ ...current, [id]: next }))}
                  selected={selected}
                  onSelect={toggleSelected}
                  locked={locked}
                  onReject={onReject}
                  onDecide={decidePending}
                  inflight={inflight}
                />
              ) : (
                <ul className="flex flex-col gap-2" aria-label="Laporan menunggu">
                  {visibleItems.map((item) => (
                    <li key={item.id}>
                      <PendingRow
                        item={item}
                        evidence={evidenceFor(item.id)}
                        onEvidence={(next) => setEvidence((current) => ({ ...current, [item.id]: next }))}
                        selected={selected.has(item.id)}
                        onSelect={(on) => toggleSelected(item.id, on)}
                        locked={locked}
                        onReject={onReject}
                        onDecide={decidePending}
                        busyAction={inflight[item.id] ?? null}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </>
      ) : (
        <>
          <HistoryList
            rows={reviewed}
            decision={view}
            onReject={onReject}
            onDecide={decideHistory}
            inflight={inflight}
            showEmpty={reviewedRequest.status === "ready"}
            canLoadOlder={reviewedCursor != null && reviewedRequest.status === "ready"}
            onLoadOlder={() => loadReviewed(reviewedCursor, view)}
          />
          {reviewedRequest.status === "loading" ? <StatusMessage tone="loading" title="Memuat riwayat…" /> : null}
          {reviewedRequest.status === "error" ? (
            <StatusMessage
              tone="error"
              title="Riwayat tidak bisa dimuat."
              action={<Button onClick={() => loadReviewed(reviewedRequest.cursor, view)}>Coba lagi</Button>}
            />
          ) : null}
        </>
      )}
    </section>
  )
}

/** Durable decision failure alert. Rendered above the rows so it survives their removal on reload. */
export function DecisionFeedbackMessage({ feedback, onReload }: { feedback: DecisionFeedback; onReload: () => void }) {
  const copy = DECISION_FAILURE_COPY[feedback.kind]
  return (
    <StatusMessage
      tone="error"
      title={copy.title}
      action={
        copy.reload ? (
          <Button type="button" onClick={onReload}>
            Muat ulang
          </Button>
        ) : undefined
      }
    >
      {copy.body}
    </StatusMessage>
  )
}

type BulkBarProps = {
  total: number
  count: number
  allSelected: boolean
  disabled: boolean
  askingReason: boolean
  note: string
  onNote: (note: string) => void
  onToggleAll: () => void
  onClear: () => void
  onApprove: () => void
  onAskReason: () => void
  onCancelReason: () => void
  onReject: () => void
}

/** Selection covers only the visible pending rows; the count is always on screen. */
export function BulkBar({
  total,
  count,
  allSelected,
  disabled,
  askingReason,
  note,
  onNote,
  onToggleAll,
  onClear,
  onApprove,
  onAskReason,
  onCancelReason,
  onReject,
}: BulkBarProps) {
  const noteValid = validRejectNote(note) != null
  return (
    <Card padding="none" className="flex flex-col gap-2 px-3 py-2" role="group" aria-label="Tindakan massal">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Checkbox
          label={allSelected ? `Batalkan semua (${total})` : `Pilih semua yang terlihat (${total})`}
          checked={allSelected}
          indeterminate={count > 0 && !allSelected}
          disabled={disabled}
          onChange={onToggleAll}
        />
        <p className="tabular-nums text-sm text-slate" aria-live="polite">
          {count === 0 ? "Belum ada yang dipilih" : `${count} dipilih`}
        </p>
        {count > 0 ? (
          <Button type="button" disabled={disabled} onClick={onClear}>
            Hapus pilihan
          </Button>
        ) : null}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Button
            type="button"
            variant="primary"
            disabled={disabled || count === 0 || askingReason}
            onClick={onApprove}
          >
            {count > 0 ? `Terima ${count}` : "Terima"}
          </Button>
          <Button type="button" disabled={disabled || count === 0 || askingReason} onClick={onAskReason}>
            {count > 0 ? `Tolak ${count}…` : "Tolak…"}
          </Button>
        </div>
      </div>
      {askingReason ? (
        <form
          className="flex flex-col gap-2 border-t border-hairline pt-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            if (noteValid) onReject()
          }}
        >
          <FieldInput
            label={`Alasan penolakan untuk ${count} laporan`}
            hint="Wajib. Alasan yang sama dicatat di setiap laporan yang dipilih."
            maxLength={REJECT_NOTE_MAX}
            value={note}
            onChange={(event) => onNote(event.target.value)}
            wrapperClassName="flex-1"
            autoFocus
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={!noteValid || count === 0}>
              Lanjut
            </Button>
            <Button type="button" onClick={onCancelReason}>
              Batal
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  )
}

type BulkConfirmProps = {
  action: BulkAction
  targets: readonly BulkTarget[]
  labels: Readonly<Record<string, string>>
  running: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Last look before anything is sent. Nothing is posted until the moderator confirms. */
export function BulkConfirm({ action, targets, labels, running, onConfirm, onCancel }: BulkConfirmProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const verb = action.kind === "approve" ? "Terima" : "Tolak"
  return (
    <Card padding="md" className="flex flex-col gap-3" role="region" aria-labelledby="bulk-confirm-title">
      <h3 id="bulk-confirm-title" ref={heading} tabIndex={-1} className="text-base font-bold outline-none">
        {verb} {targets.length} laporan?
      </h3>
      {action.kind === "reject" ? (
        <p className="text-sm break-words">
          <span className="text-slate">Alasan: </span>
          {action.note}
        </p>
      ) : (
        <p className="text-sm text-slate">Bukti dicatat sesuai pilihan di setiap laporan.</p>
      )}
      <ul className="flex flex-col divide-y divide-hairline text-sm">
        {targets.map((target) => (
          <li key={target.id} className="flex flex-wrap justify-between gap-x-3 py-1.5">
            <span className="min-w-0 break-words">{labels[target.id] ?? target.id}</span>
            {action.kind === "approve" ? (
              <span className="text-slate">Bukti: {evidenceLabel(target.evidence)}</span>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" disabled={running} onClick={onConfirm}>
          {running ? "Memproses…" : `Ya, ${verb.toLowerCase()} ${targets.length} laporan`}
        </Button>
        <Button type="button" disabled={running} onClick={onCancel}>
          Batal
        </Button>
      </div>
    </Card>
  )
}

type BulkResultsProps = {
  run: BulkRun
  action: BulkAction
  labels: Readonly<Record<string, string>>
  onRetry: () => void
  onSignIn: () => void
  onClose: () => void
  /** The session ended during or after this batch: the result cannot be dismissed, only sign-in is offered. */
  signInRequired: boolean
}

export function BulkResults({ run, action, labels, onRetry, onSignIn, onClose, signInRequired }: BulkResultsProps) {
  const applied = run.results.filter((result) => result.outcome === "approved" || result.outcome === "rejected").length
  const retryable = run.results.filter((result) => isRetryable(result.outcome)).length
  const skipped = run.results.filter((result) => result.outcome === "skipped").length
  const other = run.results.length - applied - retryable - skipped
  const summary = [
    `${applied} ${action.kind === "approve" ? "diterima" : "ditolak"}`,
    other > 0 ? `${other} tidak diubah` : null,
    skipped > 0 ? `${skipped} tidak diproses` : null,
    retryable > 0 ? `${retryable} perlu dicoba lagi` : null,
  ]
    .filter(Boolean)
    .join(", ")
  return (
    <Card padding="md" className="flex flex-col gap-3" role="status" aria-live="polite">
      <p className="font-bold">Hasil: {summary}</p>
      {run.sessionExpired ? (
        <p className="text-sm text-ember">
          Sesi berakhir di tengah proses. Laporan yang belum diproses tetap menunggu. Masuk lagi untuk melanjutkan
          moderasi.
        </p>
      ) : signInRequired ? (
        <p className="text-sm text-ember">
          Sesi berakhir. Hasil di atas sudah tercatat. Masuk lagi untuk melanjutkan moderasi.
        </p>
      ) : null}
      <ul className="flex flex-col divide-y divide-hairline text-sm">
        {run.results.map((result) => (
          <li key={result.id} className="flex flex-wrap justify-between gap-x-3 py-1.5">
            <span className="min-w-0 break-words">{labels[result.id] ?? result.id}</span>
            <span
              className={
                result.outcome === "approved" || result.outcome === "rejected"
                  ? "font-semibold text-ink"
                  : "font-semibold text-ember"
              }
            >
              {bulkOutcomeLabel(result.outcome)}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {retryable > 0 && !signInRequired ? (
          <Button type="button" variant="primary" onClick={onRetry}>
            Coba lagi {retryable} yang gagal
          </Button>
        ) : null}
        {signInRequired ? (
          <Button type="button" variant="primary" onClick={onSignIn}>
            Masuk lagi
          </Button>
        ) : null}
        {signInRequired ? null : (
          <Button type="button" onClick={onClose}>
            Tutup
          </Button>
        )}
      </div>
    </Card>
  )
}

/**
 * Shown by the route instead of the desk once the session ended while a batch was running or on screen. It keeps
 * each outcome and offers only sign-in: no queue, history, photos or decision controls.
 */
export function ExpiredBatchView({ runner, onSignIn }: { runner: BulkRunner; onSignIn: () => void }) {
  const { bulk, labels } = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot)
  if (bulk.phase === "done") {
    return (
      <BulkResults
        run={bulk.run}
        action={bulk.action}
        labels={labels}
        signInRequired
        onSignIn={onSignIn}
        onRetry={() => {}}
        onClose={() => {}}
      />
    )
  }
  return (
    <StatusMessage
      tone="error"
      title="Sesi berakhir."
      action={
        <Button type="button" variant="primary" onClick={onSignIn}>
          Masuk lagi
        </Button>
      }
    >
      {bulk.phase === "running"
        ? "Menunggu permintaan yang sudah terkirim. Laporan berikutnya tidak dikirim; hasilnya muncul di sini."
        : "Masuk lagi untuk melanjutkan moderasi."}
    </StatusMessage>
  )
}

type PendingRowProps = {
  item: AdminPendingItem
  evidence: Evidence
  onEvidence: (evidence: Evidence) => void
  selected: boolean
  onSelect: (selected: boolean) => void
  locked: boolean
  onReject: () => void
  onDecide: (body: DecideBody) => void
  busyAction: DecideBody["action"] | null
}

function PendingRow({
  item,
  evidence,
  onEvidence,
  selected,
  onSelect,
  locked,
  onReject,
  onDecide,
  busyAction,
}: PendingRowProps) {
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const title = reportTitle(item.commodityId, item.price)

  const photoOpen = item.photoKey != null && !item.photoExpired

  useEffect(() => {
    if (!photoOpen) return
    let url: string | null = null
    let active = true
    void Effect.runPromise(
      fetchAdminPhotoUrl(item.id).pipe(
        Effect.match({
          onFailure: (failure) => {
            if (active && failure instanceof LaporanClientError && failure.status === 401) onReject()
          },
          onSuccess: (next) => {
            if (!active) {
              if (next != null) URL.revokeObjectURL(next)
              return
            }
            url = next
            setPhotoUrl(next)
          },
        }),
      ),
    )
    return () => {
      active = false
      if (url != null) URL.revokeObjectURL(url)
      setPhotoUrl(null)
    }
  }, [item.id, photoOpen, onReject])

  const busy = busyAction != null || locked
  return (
    <Card padding="none" className={cn("flex gap-1 py-2 pr-3 pl-1", selected && selectedDetailRowClass)}>
      <Checkbox
        hideLabel
        label={`Pilih ${title}`}
        checked={selected}
        disabled={locked}
        onChange={(event) => onSelect(event.target.checked)}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <ReportHeading commodityId={item.commodityId} price={item.price} />
          <Badge tone="neutral">Menunggu</Badge>
        </div>
        <p className="text-sm">
          {outletLabel(item.outlet)} · {placeText(item.placeCode)}
        </p>
        <PihpsComparisonText item={item} />
        <p className="text-xs text-slate">
          Dilihat {formatDateShort(item.seenOn)} · {item.alias ?? "Anonim"} · dikirim{" "}
          {formatHealthTime(item.submittedAt)}
        </p>
        {item.photoExpired ? <PendingPhotoExpired className="mt-1" /> : null}
        {photoOpen && photoUrl != null ? (
          <img
            src={photoUrl}
            alt={`Foto bukti ${title}`}
            className="mt-1 max-h-40 w-full rounded-md object-contain sm:w-64"
          />
        ) : null}
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <FieldSelect
            label="Bukti"
            value={evidence}
            disabled={busy}
            onChange={(event) => onEvidence(evidenceOf(event.target.value))}
            wrapperClassName="w-full sm:w-44"
          >
            <option value="none">Tanpa bukti</option>
            <option value="receipt">Struk</option>
            <option value="board">Papan harga</option>
          </FieldSelect>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => onDecide({ id: item.id, action: "approve", evidence })}
          >
            {busyAction === "approve" ? "Memproses…" : "Terima"}
          </Button>
          <Button type="button" disabled={busy} aria-expanded={rejecting} onClick={() => setRejecting((open) => !open)}>
            {busyAction === "reject" ? "Memproses…" : "Tolak…"}
          </Button>
        </div>
        {rejecting ? (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault()
              const valid = validRejectNote(note)
              if (valid != null) onDecide({ id: item.id, action: "reject", note: valid })
            }}
          >
            <FieldInput
              label="Catatan penolakan"
              maxLength={REJECT_NOTE_MAX}
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
              wrapperClassName="flex-1"
            />
            <Button type="submit" disabled={busy || validRejectNote(note) == null}>
              Kirim penolakan
            </Button>
          </form>
        ) : null}
      </div>
    </Card>
  )
}

function HistoryList({
  rows,
  decision,
  onDecide,
  onReject,
  inflight,
  showEmpty,
  canLoadOlder,
  onLoadOlder,
}: {
  rows: readonly AdminReviewedItem[]
  decision: ReviewedDecision
  onDecide: (body: DecideBody) => void
  onReject: () => void
  inflight: Readonly<Record<string, DecideBody["action"]>>
  showEmpty: boolean
  canLoadOlder: boolean
  onLoadOlder: () => void
}) {
  const [note, setNote] = useState("")
  const [active, setActive] = useState<string | null>(null)
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader
        title={decision === "reviewed" ? "Diterima" : "Ditolak"}
        description={decision === "rejected" ? "Termasuk laporan yang ditarik setelah diterima." : undefined}
      />
      {showEmpty && rows.length === 0 ? (
        <StatusMessage
          tone="empty"
          title={
            decision === "reviewed"
              ? "Belum ada laporan yang diterima."
              : "Belum ada laporan yang ditolak atau ditarik."
          }
        />
      ) : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id}>
            <HistoryRow
              row={row}
              busyAction={inflight[row.id] ?? null}
              takedownOpen={active === row.id}
              note={note}
              onNote={setNote}
              onOpen={() => {
                setActive(row.id)
                setNote("")
              }}
              onCancel={() => setActive(null)}
              onDecide={onDecide}
              onReject={onReject}
            />
          </li>
        ))}
      </ul>
      {canLoadOlder ? (
        <Button type="button" onClick={onLoadOlder}>
          Muat riwayat lebih lama
        </Button>
      ) : null}
    </section>
  )
}

type HistoryRowProps = {
  row: AdminReviewedItem
  busyAction: DecideBody["action"] | null
  takedownOpen: boolean
  note: string
  onNote: (note: string) => void
  onOpen: () => void
  onCancel: () => void
  onDecide: (body: DecideBody) => void
  onReject: () => void
}

/** One decided report. Takedown exists only on accepted rows and needs a note. */
export function HistoryRow({
  row,
  busyAction,
  takedownOpen,
  note,
  onNote,
  onOpen,
  onCancel,
  onDecide,
  onReject,
}: HistoryRowProps) {
  const busy = busyAction != null
  return (
    <Card padding="none" className="flex flex-col gap-1 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <ReportHeading commodityId={row.commodityId} price={row.price} />
        <Badge tone="neutral">{row.status === "reviewed" ? "Diterima" : "Ditolak"}</Badge>
      </div>
      <p className="text-sm">
        {outletLabel(row.outlet)} · {placeText(row.placeCode)}
      </p>
      <p className="text-sm text-slate">{decisionText(row)}</p>
      {row.status === "rejected" && row.reviewNote != null ? (
        <p className="text-sm break-words">
          <span className="text-slate">Catatan: </span>
          {row.reviewNote}
        </p>
      ) : null}
      {row.hasPhoto ? <AdminThumb id={row.id} onReject={onReject} /> : null}
      {row.status === "reviewed" ? (
        <form
          className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            if (!takedownOpen) return onOpen()
            const valid = validRejectNote(note)
            if (valid != null) onDecide({ id: row.id, action: "takedown", note: valid })
          }}
        >
          {takedownOpen ? (
            <FieldInput
              label="Catatan penarikan"
              hint="Laporan akan hilang dari daftar publik."
              maxLength={REJECT_NOTE_MAX}
              value={note}
              disabled={busy}
              onChange={(event) => onNote(event.target.value)}
              wrapperClassName="flex-1"
            />
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || (takedownOpen && validRejectNote(note) == null)}>
              {busyAction === "takedown" ? "Memproses…" : takedownOpen ? "Tarik laporan" : "Tarik…"}
            </Button>
            {takedownOpen ? (
              <Button type="button" disabled={busy} onClick={onCancel}>
                Batal
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </Card>
  )
}

type PendingTableProps = {
  items: readonly AdminPendingItem[]
  evidenceFor: (id: string) => Evidence
  onEvidence: (id: string, evidence: Evidence) => void
  selected: ReadonlySet<string>
  onSelect: (id: string, selected: boolean) => void
  locked: boolean
  onReject: () => void
  onDecide: (body: DecideBody) => void
  inflight: Readonly<Record<string, DecideBody["action"]>>
}

/** Desktop queue: one comparable row per report, details and rejection note on demand. */
function PendingTable({
  items,
  evidenceFor,
  onEvidence,
  selected,
  onSelect,
  locked,
  onReject,
  onDecide,
  inflight,
}: PendingTableProps) {
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState("")
  return (
    <div className="min-w-0 overflow-x-auto rounded-xl border border-hairline bg-paper">
      <table className={tableClass}>
        <caption className="sr-only">Laporan menunggu tinjauan. Pilih baris untuk tindakan massal.</caption>
        <thead>
          <tr>
            <th scope="col" className={thClass("start", "w-12 px-2")}>
              <span className="sr-only">Pilih</span>
            </th>
            <th scope="col" className={thClass("start", "px-3")}>
              Komoditas
            </th>
            <th scope="col" className={thClass("end", "px-3")}>
              Harga laporan
            </th>
            <th scope="col" className={thClass("end", "px-3")}>
              PIHPS
            </th>
            <th scope="col" className={thClass("end", "px-3")}>
              Selisih
            </th>
            <th scope="col" className={thClass("start", "px-3")}>
              Lokasi
            </th>
            <th scope="col" className={thClass("start", "px-3")}>
              Bukti
            </th>
            <th scope="col" className={thClass("start", "px-3")}>
              <span className="sr-only">Tindakan</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const title = reportTitle(item.commodityId, item.price)
            const busyAction = inflight[item.id] ?? null
            const busy = busyAction != null || locked
            const change = pihpsChange(item)
            const isOpen = open === item.id
            const isSelected = selected.has(item.id)
            const toggle = () => {
              setOpen(isOpen ? null : item.id)
              setNote("")
            }
            return (
              <Fragment key={item.id}>
                <tr className={isSelected ? selectedDetailRowClass : undefined}>
                  <td className={tdClass("start", "px-2 py-1")}>
                    <Checkbox
                      hideLabel
                      label={`Pilih ${title}`}
                      checked={isSelected}
                      disabled={locked}
                      onChange={(event) => onSelect(item.id, event.target.checked)}
                    />
                  </td>
                  <td className={tdClass("start", "px-3 font-semibold")}>
                    <span className="whitespace-nowrap">{commodityOf(item.commodityId)?.name ?? item.commodityId}</span>
                    <span className="block whitespace-nowrap text-xs font-normal text-slate">
                      {outletLabel(item.outlet)} · dilihat {formatDateShort(item.seenOn)}
                    </span>
                  </td>
                  <td className={tdClass("end", "px-3 whitespace-nowrap font-semibold")}>
                    {priceText(item.commodityId, item.price)}
                  </td>
                  <td className={tdClass("end", "px-3 whitespace-nowrap text-slate")}>
                    {item.pihpsPrice == null ? "—" : priceText(item.commodityId, item.pihpsPrice)}
                  </td>
                  <td className={tdClass("end", "px-3")}>
                    {change == null ? (
                      <span className="text-slate">—</span>
                    ) : (
                      <Comparison relation={pihpsRelation(change)}>{signedPct(change)}</Comparison>
                    )}
                  </td>
                  <td className={tdClass("start", "min-w-44 px-3")}>
                    {placeByCode(item.placeCode)?.name ?? item.placeCode}
                    <span className="block text-xs text-slate">{provinces.get(item.placeCode.slice(0, 2)) ?? ""}</span>
                  </td>
                  <td className={tdClass("start", "px-3 py-1")}>
                    <FieldSelect
                      label={`Bukti untuk ${title}`}
                      hideLabel
                      value={evidenceFor(item.id)}
                      disabled={busy}
                      onChange={(event) => onEvidence(item.id, evidenceOf(event.target.value))}
                      wrapperClassName="w-36"
                    >
                      <option value="none">Tanpa bukti</option>
                      <option value="receipt">Struk</option>
                      <option value="board">Papan harga</option>
                    </FieldSelect>
                  </td>
                  <td className={tdClass("start", "px-3 py-1")}>
                    <div className="flex justify-end gap-2 whitespace-nowrap">
                      <Button
                        type="button"
                        variant="primary"
                        aria-label={`Terima ${title}`}
                        disabled={busy}
                        onClick={() => onDecide({ id: item.id, action: "approve", evidence: evidenceFor(item.id) })}
                      >
                        {busyAction === "approve" ? "Memproses…" : "Terima"}
                      </Button>
                      <Button
                        type="button"
                        aria-label={`Tolak atau lihat rincian ${title}`}
                        aria-expanded={isOpen}
                        aria-controls={`rincian-${item.id}`}
                        disabled={busy && !isOpen}
                        onClick={toggle}
                      >
                        {busyAction === "reject" ? "Memproses…" : isOpen ? "Tutup" : "Tolak…"}
                      </Button>
                    </div>
                  </td>
                </tr>
                {isOpen ? (
                  <tr id={`rincian-${item.id}`} className="bg-canvas">
                    <td className={tdClass("start", "px-2")} />
                    <td colSpan={7} className={tdClass("start", "px-3 py-3")}>
                      <PendingDetails item={item} onReject={onReject} />
                      <form
                        className="mt-2 flex items-end gap-2"
                        onSubmit={(event) => {
                          event.preventDefault()
                          const valid = validRejectNote(note)
                          if (valid != null) onDecide({ id: item.id, action: "reject", note: valid })
                        }}
                      >
                        <FieldInput
                          label={`Catatan penolakan untuk ${title}`}
                          maxLength={REJECT_NOTE_MAX}
                          value={note}
                          disabled={busy}
                          onChange={(event) => setNote(event.target.value)}
                          wrapperClassName="flex-1"
                          autoFocus
                        />
                        <Button type="submit" disabled={busy || validRejectNote(note) == null}>
                          Kirim penolakan
                        </Button>
                      </form>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Secondary facts kept out of the row: reporter alias, submission time, comparison sentence and photo. */
export function PendingDetails({ item, onReject }: { item: AdminPendingItem; onReject: () => void }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-slate">{pihpsComparison(item)}</p>
      <p className="text-slate">
        {item.alias ?? "Anonim"} · dikirim {formatHealthTime(item.submittedAt)}
      </p>
      {item.photoExpired ? (
        <PendingPhotoExpired />
      ) : item.photoKey != null ? (
        <AdminThumb id={item.id} onReject={onReject} />
      ) : (
        <p className="text-slate">Tanpa foto</p>
      )}
    </div>
  )
}

/** Shown instead of the photo once its 30-day pending window has passed. The decision buttons stay usable. */
export function PendingPhotoExpired({ className }: { className?: string }) {
  return (
    <p className={cn("max-w-prose text-sm", className)}>
      <span className="font-semibold text-ink">{PENDING_PHOTO_EXPIRED_TITLE}</span>{" "}
      <span className="text-slate">{PENDING_PHOTO_EXPIRED_BODY}</span>
    </p>
  )
}

function AdminThumb({ id, onReject }: { id: string; onReject: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let current: string | null = null
    void Effect.runPromise(
      fetchAdminPhotoUrl(id).pipe(
        Effect.match({
          onFailure: (failure) => {
            if (failure instanceof LaporanClientError && failure.status === 401) onReject()
          },
          onSuccess: (next) => {
            current = next
            setUrl(next)
          },
        }),
      ),
    )
    return () => {
      if (current != null) URL.revokeObjectURL(current)
    }
  }, [id, onReject])
  if (url == null) return null
  return <img src={url} alt="" className="max-h-40 w-full rounded-md object-contain sm:w-64" />
}

function evidenceOf(value: string): Evidence {
  switch (value) {
    case "receipt":
    case "board":
    case "none":
      return value
    default:
      return "none"
  }
}
