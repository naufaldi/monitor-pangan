import { Context, Data, Effect, Layer, Schema } from "effect"
import { SP2KP_COMMODITIES, SP2KP_SOURCE_ID } from "../data/sp2kp-catalog.ts"
import { Sp2kpNationalSchema, Sp2kpPointSchema, type Sp2kpNational } from "../data/sp2kp-schema.ts"
import { ensureMigrated, type D1Database } from "./d1-store.ts"

export class Sp2kpReadError extends Data.TaggedError("Sp2kpReadError")<{ readonly message: string }> {}

export class Sp2kpReadStore extends Context.Tag("Sp2kpReadStore")<
  Sp2kpReadStore,
  {
    readonly national: () => Effect.Effect<Sp2kpNational, Sp2kpReadError>
  }
>() {}

const readError = (cause: unknown) => new Sp2kpReadError({ message: String(cause) })
const StoredPoints = Schema.Array(Sp2kpPointSchema)

/**
 * National HNT only. The query names its own table and source, so no PIHPS row can be
 * returned and no HNT row can reach a provincial read. Stored rows are validated before
 * they are exposed; a malformed row fails the read instead of being skipped or zeroed.
 */
export const sp2kpReadStoreLayer = (db: D1Database) => {
  const query = (sql: string, values: readonly unknown[]) =>
    ensureMigrated(db).pipe(
      Effect.mapError(readError),
      Effect.andThen(() =>
        Effect.tryPromise({
          try: () =>
            db
              .prepare(sql)
              .bind(...values)
              .all<unknown>(),
          catch: readError,
        }),
      ),
      Effect.flatMap(Schema.decodeUnknown(Schema.Struct({ results: Schema.Array(Schema.Unknown) }))),
      Effect.mapError(readError),
      Effect.map((result) => result.results),
    )

  const national = Effect.fn("Sp2kpReadStore.national")(function* () {
    const series = yield* Effect.forEach(SP2KP_COMMODITIES, (commodity) =>
      Effect.gen(function* () {
        const points = yield* query(
          "SELECT date, price FROM sp2kp_national_prices WHERE commodity_id = ? AND source_id = ? ORDER BY date DESC LIMIT 2",
          [commodity.id, SP2KP_SOURCE_ID],
        ).pipe(Effect.flatMap(Schema.decodeUnknown(StoredPoints)), Effect.mapError(readError))
        return {
          commodityId: commodity.id,
          name: commodity.name,
          unit: commodity.unit,
          latest: points[0] ?? null,
          previous: points[1] ?? null,
        }
      }),
    )
    return yield* Schema.decodeUnknown(Sp2kpNationalSchema)({ source: SP2KP_SOURCE_ID, series }).pipe(
      Effect.mapError(readError),
    )
  })

  return Layer.succeed(Sp2kpReadStore, { national })
}
