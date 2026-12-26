import { Cause, Context, DateTime, Duration, Effect, Exit, Layer, Option } from "effect"
import { SP2KP_COMMODITIES, SP2KP_METHOD_FROM, type Sp2kpCommodity } from "../data/sp2kp-catalog.ts"
import {
  type Sp2kpError,
  observationsFromEnvelope,
  requestHistory,
  validateRange,
  type Sp2kpObservation,
} from "../data/sp2kp-hnt.ts"
import { addIsoDays } from "../lib/civil-date.ts"
import { Sp2kpSyncStore } from "./sp2kp-sync-store.ts"

/** One weekday trigger after both PIHPS runs; 12:00 UTC is 19:00 Asia/Jakarta. */
export const SP2KP_REFRESH_CRON = "0 12 * * MON-FRI"
/** Inclusive rolling window for late publication and revisions; never a historical backfill. */
export const SP2KP_REFRESH_DAYS = 7
const REQUEST_GAP_MS = 500
const JAKARTA = DateTime.zoneUnsafeMakeNamed("Asia/Jakarta")

export const sp2kpRefreshRange = (today: string): { readonly from: string; readonly to: string } | null => {
  if (today < SP2KP_METHOD_FROM) return null
  const earliest = addIsoDays(today, -(SP2KP_REFRESH_DAYS - 1))
  // biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexically; Math.max would coerce them to NaN.
  return { from: earliest < SP2KP_METHOD_FROM ? SP2KP_METHOD_FROM : earliest, to: today }
}

export class Sp2kpHistorySource extends Context.Tag("Sp2kpHistorySource")<
  Sp2kpHistorySource,
  {
    readonly fetchHistory: (input: {
      readonly commodity: Sp2kpCommodity
      readonly from: string
      readonly to: string
      readonly fetchedAt: string
    }) => Effect.Effect<unknown, Sp2kpError>
  }
>() {}

export const Sp2kpHistoryLive = Layer.succeed(Sp2kpHistorySource, {
  fetchHistory: (input) => requestHistory(input),
})

export type Sp2kpRefreshResult = {
  readonly range: { readonly from: string; readonly to: string } | null
  readonly observations: number
  readonly rowsUpserted: number
  readonly revisions: number
}

/**
 * One bounded scheduled refresh: five sequential keyless requests, validate every response,
 * then apply all observations in one guarded D1 batch. Any failure records an error job and
 * rejects so the trigger is visible as failed; no in-run retry.
 */
export const refreshSp2kp = Effect.fn("Sp2kp.refresh")(function* (scheduledTime?: number) {
  const source = yield* Sp2kpHistorySource
  const store = yield* Sp2kpSyncStore
  const clock = scheduledTime === undefined ? yield* DateTime.now : DateTime.unsafeMake(scheduledTime)
  const startedAt = DateTime.formatIso(clock)
  const today = DateTime.formatIsoDate(DateTime.setZone(clock, JAKARTA))
  const range = sp2kpRefreshRange(today)
  if (range === null) {
    yield* Effect.logInfo({
      event: "sp2kp_refresh",
      outcome: "noop",
      reason: "before_method",
      scheduledTime: startedAt,
    })
    return { range: null, observations: 0, rowsUpserted: 0, revisions: 0 } satisfies Sp2kpRefreshResult
  }
  const window = range
  let observations = 0
  let rowsUpserted = 0
  let revisions = 0
  const outcome = yield* Effect.exit(
    Effect.gen(function* () {
      yield* validateRange(window.from, window.to, today)
      const all: Sp2kpObservation[] = []
      for (const [index, commodity] of SP2KP_COMMODITIES.entries()) {
        if (index > 0) yield* Effect.sleep(Duration.millis(REQUEST_GAP_MS))
        const envelope = yield* source.fetchHistory({
          commodity,
          from: window.from,
          to: window.to,
          fetchedAt: startedAt,
        })
        all.push(...(yield* observationsFromEnvelope(envelope, startedAt)))
      }
      observations = all.length
      const applied = yield* store.apply(all)
      rowsUpserted = applied.priceChanges
      revisions = applied.revisionChanges
      return { range: window, observations, rowsUpserted, revisions } satisfies Sp2kpRefreshResult
    }),
  )

  const failure = Exit.isFailure(outcome) ? Option.getOrNull(Cause.failureOption(outcome.cause)) : null
  const category = Exit.isSuccess(outcome) ? "complete" : (failure?._tag ?? "Defect")
  const details = {
    event: "sp2kp_refresh",
    range: `${window.from}..${window.to}`,
    outcome: Exit.isSuccess(outcome) ? "complete" : "error",
    category,
    observations,
    rowsUpserted,
    revisions,
  }
  if (Exit.isFailure(outcome)) yield* Effect.logError(details)
  const recorded = yield* Effect.exit(
    store.recordJob({
      startedAt,
      status: Exit.isSuccess(outcome) ? "complete" : "error",
      rowsUpserted,
      note: `range=${window.from}..${window.to} observations=${observations} changed=${rowsUpserted} revisions=${revisions} category=${category}`,
    }),
  )
  if (Exit.isFailure(recorded)) {
    yield* Effect.logError({
      ...details,
      event: "sp2kp_job_record_failed",
      originalCategory: category,
      category: "StoreError",
      jobRecorded: false,
    })
  }
  if (Exit.isFailure(outcome)) return yield* Effect.failCause(outcome.cause)
  if (Exit.isFailure(recorded)) return yield* Effect.failCause(recorded.cause)
  yield* Effect.logInfo({ ...details, jobRecorded: true })
  return outcome.value
})
