import { Context, Effect, Layer, Schema } from "effect"
import { SP2KP_SOURCE_ID } from "../data/sp2kp-catalog.ts"
import { sp2kpRevisionSql, sp2kpUpsertSql, type Sp2kpObservation } from "../data/sp2kp-hnt.ts"
import { ensureMigrated, type D1Database } from "./d1-store.ts"
import { StoreError } from "./ingest.ts"

export type Sp2kpSyncResult = {
  readonly priceChanges: number
  readonly revisionChanges: number
}

export type Sp2kpJobRecord = {
  readonly startedAt: string
  readonly status: "complete" | "error"
  readonly rowsUpserted: number
  readonly note: string
}

export class Sp2kpSyncStore extends Context.Tag("Sp2kpSyncStore")<
  Sp2kpSyncStore,
  {
    readonly apply: (observations: readonly Sp2kpObservation[]) => Effect.Effect<Sp2kpSyncResult, StoreError>
    readonly recordJob: (job: Sp2kpJobRecord) => Effect.Effect<void, StoreError>
  }
>() {}

const storeError = (cause: unknown) => new StoreError({ message: String(cause) })
const RunChanges = Schema.Array(
  Schema.Struct({
    meta: Schema.Struct({ changes: Schema.Number.pipe(Schema.int(), Schema.nonNegative()) }),
  }),
)

/** Scheduled writes only touch the self-contained SP2KP tables and append a job row. */
export const sp2kpSyncStoreLayer = (db: D1Database) => {
  const apply = Effect.fn("Sp2kpSyncStore.apply")(function* (observations: readonly Sp2kpObservation[]) {
    if (observations.length === 0) return { priceChanges: 0, revisionChanges: 0 } satisfies Sp2kpSyncResult
    yield* ensureMigrated(db)
    const payload = JSON.stringify(
      observations.map((row) => ({
        date: row.date,
        commodityId: row.commodity_id,
        sourceId: row.source_id,
        price: row.price,
        fetchedAt: row.fetched_at,
        rawRef: row.raw_ref ?? null,
      })),
    )
    const results = yield* Effect.tryPromise({
      try: () =>
        db.batch([db.prepare(sp2kpRevisionSql("?")).bind(payload), db.prepare(sp2kpUpsertSql("?")).bind(payload)]),
      catch: storeError,
    }).pipe(Effect.flatMap(Schema.decodeUnknown(RunChanges)), Effect.mapError(storeError))
    const revisionChanges = results[0]?.meta.changes ?? 0
    const priceChanges = results[1]?.meta.changes ?? 0
    return { priceChanges, revisionChanges } satisfies Sp2kpSyncResult
  })

  const recordJob = Effect.fn("Sp2kpSyncStore.recordJob")(function* (job: Sp2kpJobRecord) {
    yield* ensureMigrated(db)
    yield* Effect.tryPromise({
      try: () =>
        db
          .prepare("INSERT INTO job_runs (started_at, source_id, status, rows_upserted, note) VALUES (?, ?, ?, ?, ?)")
          .bind(job.startedAt, SP2KP_SOURCE_ID, job.status, job.rowsUpserted, job.note)
          .run(),
      catch: storeError,
    })
  })

  return Layer.succeed(Sp2kpSyncStore, { apply, recordJob })
}
