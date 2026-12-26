import { useEffect, useRef, useState } from "react"
import { Effect } from "effect"
import { Badge, Button, Panel, Stat, StatList, StatusMessage } from "@monitor-pangan/ui"
import type { AdminPihpsStatus } from "#/data/admin-pihps-schema.ts"
import { formatHealthTime } from "#/data/health-copy.ts"
import { fetchAdminPihpsStatus, LaporanClientError } from "#/data/laporan-client.ts"
import { formatDateShort } from "#/lib/format.ts"
import { pihpsFailureCopy, pihpsStatusDescription, pihpsStatusLabel } from "./admin-copy.ts"

const RUNBOOK_URL = "https://github.com/naufaldi/monitor-pangan/blob/main/docs/operations/pihps.md"

type PanelState = { status: "loading" } | { status: "error" } | { status: "ready"; data: AdminPihpsStatus }

/** Read-only feed evidence. Reloading rereads stored records; it never asks PIHPS for data. */
type PihpsAdminPanelProps = {
  onSessionExpired: () => void
  /** A moderation batch is being confirmed or sent: no refresh may start. */
  locked?: boolean
}

export function PihpsAdminPanel({ onSessionExpired, locked = false }: PihpsAdminPanelProps) {
  const [state, setState] = useState<PanelState>({ status: "loading" })
  const generation = useRef(0)
  const load = () => {
    if (locked) return
    const current = ++generation.current
    setState({ status: "loading" })
    void Effect.runPromise(
      fetchAdminPihpsStatus().pipe(
        Effect.match({
          onFailure: (failure) => {
            if (generation.current !== current) return
            if (failure instanceof LaporanClientError && failure.status === 401) onSessionExpired()
            else setState({ status: "error" })
          },
          onSuccess: (data) => {
            if (generation.current === current) setState({ status: "ready", data })
          },
        }),
      ),
    )
  }
  useEffect(() => {
    load()
    return () => {
      generation.current += 1
    }
  }, [])

  const description =
    state.status === "ready"
      ? `Diperiksa ${formatHealthTime(state.data.health.checkedAt)}`
      : "Catatan impor otomatis dari PIHPS Bank Indonesia."
  return (
    <Panel
      title="Status PIHPS"
      description={description}
      toolbar={
        <Button type="button" onClick={load} disabled={state.status === "loading" || locked}>
          Muat ulang
        </Button>
      }
    >
      <div className="flex flex-col gap-2 px-4 py-3">
        {state.status === "loading" ? (
          <StatusMessage tone="loading" title="Memuat status PIHPS…" bare className="px-0 py-0" />
        ) : null}
        {state.status === "error" ? (
          <StatusMessage tone="error" title="Status PIHPS tidak bisa dimuat." bare className="px-0 py-0" />
        ) : null}
        {state.status === "ready" ? <PihpsStatusBody data={state.data} /> : null}
      </div>
    </Panel>
  )
}

function PihpsStatusBody({ data }: { data: AdminPihpsStatus }) {
  const { health, lastAttempt, lastImport, unresolvedTradingDays } = data
  const alarming = health.status === "degraded" || health.status === "unavailable"
  const backlog =
    unresolvedTradingDays == null
      ? "Survei belum selesai: tidak diketahui"
      : unresolvedTradingDays === 0
        ? "Semua survei hari kerja sudah diperiksa"
        : `${unresolvedTradingDays} hari kerja belum selesai${health.oldestUnresolvedDate == null ? "" : `, tertua ${formatDateShort(health.oldestUnresolvedDate)}`}`
  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={alarming ? "ember" : "neutral"}>{pihpsStatusLabel(health.status)}</Badge>
          <p className="tabular-nums text-sm text-ink">
            {backlog} · harga terbaru{" "}
            {health.latestPricedDate == null ? "belum ada" : formatDateShort(health.latestPricedDate)}
          </p>
        </div>
        <p className="text-sm text-slate">{pihpsStatusDescription(health.status)}</p>
      </div>
      {lastAttempt != null && lastAttempt.reason != null ? (
        <p className="text-sm">
          <span className="font-semibold text-ember">Alasan gagal: </span>
          {pihpsFailureCopy(lastAttempt.reason)}{" "}
          <a
            className="font-semibold text-ink underline underline-offset-2"
            href={RUNBOOK_URL}
            target="_blank"
            rel="noreferrer"
          >
            Panduan penanganan
          </a>
        </p>
      ) : null}
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">
          Rincian impor
        </summary>
        <StatList columns={4} className="pt-1">
          <Stat
            label="Percobaan terakhir"
            value={lastAttempt == null ? "Belum ada" : formatHealthTime(lastAttempt.at)}
            hint={
              lastAttempt == null
                ? undefined
                : `${lastAttempt.outcome === "complete" ? "Selesai" : "Gagal"}${lastAttempt.targetDate == null ? "" : ` · survei ${formatDateShort(lastAttempt.targetDate)}`}`
            }
          />
          <Stat
            label="Impor terakhir berisi data"
            value={lastImport == null ? "Belum ada" : formatHealthTime(lastImport.at)}
            hint={
              lastImport == null
                ? undefined
                : `${lastImport.rowsUpserted} baris${lastImport.targetDate == null ? "" : ` · survei ${formatDateShort(lastImport.targetDate)}`}`
            }
          />
          <Stat
            label="Survei terbaru dengan harga"
            value={health.latestPricedDate == null ? "Belum ada" : formatDateShort(health.latestPricedDate)}
            hint={
              health.latestCheckedDate == null
                ? undefined
                : `Terakhir diperiksa ${formatDateShort(health.latestCheckedDate)}`
            }
          />
          <Stat
            label="Survei belum selesai"
            accent={unresolvedTradingDays != null && unresolvedTradingDays > 0 ? "ember" : undefined}
            value={
              unresolvedTradingDays == null
                ? "Tidak diketahui"
                : unresolvedTradingDays === 0
                  ? "Tidak ada"
                  : `${unresolvedTradingDays} hari kerja`
            }
            hint={
              health.oldestUnresolvedDate == null ? undefined : `Tertua ${formatDateShort(health.oldestUnresolvedDate)}`
            }
          />
        </StatList>
      </details>
    </>
  )
}
