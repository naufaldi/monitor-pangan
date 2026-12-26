import { Effect, Schema } from "effect"
import type { AdminPihpsStatus, PihpsFailureReason } from "../data/admin-pihps-schema.ts"
import { CivilDateSchema } from "../data/price-schema.ts"
import { pihpsHealthReport } from "./pihps-health.ts"
import { PihpsHealthReadStore } from "./price-store.ts"

const NOTE = /^target=(\d{4}-\d{2}-\d{2}|none) category=([A-Za-z]+)$/

const reasonOf = (category: string): PihpsFailureReason => {
  switch (category) {
    case "PihpsFetchError":
      return "fetch"
    case "PihpsDecodeError":
      return "decode"
    case "StoreError":
      return "store"
    case "Defect":
      return "unexpected"
    default:
      return "unknown"
  }
}

/** Only the recorded `target=<date|none> category=<tag>` shape is read; any other note yields nulls, never raw text. */
export const parseJobNote = (note: string | null): { targetDate: string | null; category: string | null } => {
  const match = note == null ? null : NOTE.exec(note)
  if (match == null) return { targetDate: null, category: null }
  const target = match[1] ?? "none"
  return { targetDate: Schema.is(CivilDateSchema)(target) ? target : null, category: match[2] ?? null }
}

/** Read-only pipeline evidence for signed-in admins. No ingestion, retries, or source HTTP. */
export const adminPihpsStatus = Effect.fn("Admin.pihpsStatus")(function* () {
  const { report, unresolvedTradingDays } = yield* pihpsHealthReport()
  const store = yield* PihpsHealthReadStore
  const jobs = yield* store
    .jobs()
    .pipe(
      Effect.catchAll(() =>
        Effect.logError({ event: "admin_pihps_jobs_unavailable" }).pipe(Effect.as({ attempt: null, lastImport: null })),
      ),
    )
  const attempt = jobs.attempt
  const attemptNote = parseJobNote(attempt?.note ?? null)
  const importNote = parseJobNote(jobs.lastImport?.note ?? null)
  const outcome = attempt?.status === "complete" ? ("complete" as const) : ("error" as const)
  const status: AdminPihpsStatus = {
    health: report,
    lastAttempt:
      attempt == null
        ? null
        : {
            at: attempt.started_at,
            outcome,
            targetDate: attemptNote.targetDate,
            reason:
              outcome === "complete" ? null : attemptNote.category == null ? "unknown" : reasonOf(attemptNote.category),
            rowsUpserted: attempt.rows_upserted,
          },
    lastImport:
      jobs.lastImport == null
        ? null
        : {
            at: jobs.lastImport.started_at,
            targetDate: importNote.targetDate,
            rowsUpserted: jobs.lastImport.rows_upserted,
          },
    unresolvedTradingDays,
  }
  return status
})
