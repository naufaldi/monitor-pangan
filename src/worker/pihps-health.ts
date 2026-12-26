import { DateTime, Effect, Schema } from "effect"
import { STATIC_LIVE_THROUGH } from "../data/fresh-prices.ts"
import { PihpsHealthSchema } from "../data/health-schema.ts"
import { nextIsoDay, isTradingDay } from "../lib/civil-date.ts"
import { PihpsHealthReadStore } from "./price-store.ts"
export { PihpsHealthSchema } from "../data/health-schema.ts"

const JAKARTA = DateTime.zoneUnsafeMakeNamed("Asia/Jakarta")

/** Coverage is daily evidence; job success is independent evidence of invocation completion. */
export const pihpsHealthReport = Effect.fn("Pihps.healthReport")(function* () {
  const now = yield* DateTime.now
  const checkedAt = DateTime.formatIso(now)
  const local = DateTime.setZone(now, JAKARTA)
  const today = DateTime.formatIsoDate(local)
  const parts = DateTime.toParts(local)
  const beforeDeadline = parts.hours * 60 + parts.minutes < 17 * 60 + 45
  const store = yield* PihpsHealthReadStore
  return yield* store.evidence(STATIC_LIVE_THROUGH, today).pipe(
    Effect.flatMap((evidence) => {
      const completed = evidence.coverage.filter((day) => day.status === "live" || day.status === "empty")
      const finalized = new Set(completed.map((day) => day.date))
      let oldestUnresolvedDate: string | null = null
      let unresolvedTradingDays = 0
      for (let date = nextIsoDay(STATIC_LIVE_THROUGH); date <= today; date = nextIsoDay(date)) {
        if (isTradingDay(date) && !finalized.has(date)) {
          oldestUnresolvedDate ??= date
          unresolvedTradingDays += 1
        }
        if (date === today) break
      }
      const attempt = evidence.attempts[0]
      const success = evidence.successes[0]
      const lastAttemptOutcome =
        attempt == null ? null : attempt.status === "complete" ? ("complete" as const) : ("error" as const)
      const invocationHealthy = success != null && lastAttemptOutcome === "complete"
      const status = !invocationHealthy
        ? "degraded"
        : oldestUnresolvedDate == null
          ? "ok"
          : oldestUnresolvedDate === today && beforeDeadline
            ? "waiting"
            : "degraded"
      return Schema.decodeUnknown(PihpsHealthSchema)({
        status,
        checkedAt,
        latestCheckedDate: completed.at(-1)?.date ?? null,
        latestPricedDate: evidence.latestPricedDate,
        oldestUnresolvedDate,
        lastAttemptAt: attempt?.started_at ?? null,
        lastAttemptOutcome,
        lastSuccessfulRunAt: success?.started_at ?? null,
      }).pipe(Effect.map((report) => ({ report, unresolvedTradingDays: unresolvedTradingDays as number | null })))
    }),
    Effect.catchAll(() =>
      Effect.logError({ event: "pihps_health_unavailable" }).pipe(
        Effect.as({
          report: {
            status: "unavailable" as const,
            checkedAt,
            latestCheckedDate: null,
            latestPricedDate: null,
            oldestUnresolvedDate: null,
            lastAttemptAt: null,
            lastAttemptOutcome: null,
            lastSuccessfulRunAt: null,
          },
          unresolvedTradingDays: null as number | null,
        }),
      ),
    ),
  )
})

export const pihpsHealth = Effect.fn("Pihps.health")(function* () {
  const { report } = yield* pihpsHealthReport()
  return Response.json(report, {
    status: report.status === "unavailable" || report.status === "degraded" ? 503 : 200,
    headers: { "cache-control": "no-store" },
  })
})
