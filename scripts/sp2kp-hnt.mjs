import { DateTime, Effect, Schema } from "effect"
import { SP2KP_COMMODITIES } from "../src/data/sp2kp-catalog.ts"
import {
  MAX_RANGE_DAYS,
  ObservationSchema,
  SP2KP_HISTORY_URL,
  Sp2kpError,
  jakartaDate,
  observationsFromEnvelope,
  requestHistory,
  sp2kpRevisionSql,
  sp2kpUpsertSql,
  validateRange,
} from "../src/data/sp2kp-hnt.ts"
import { DateSchema, writeJsonAtomic } from "./pihps-scrape.mjs"
import { quote } from "./price-import.mjs"

export {
  MAX_RANGE_DAYS,
  SP2KP_HISTORY_URL,
  Sp2kpError,
  jakartaDate,
  observationsFromEnvelope,
  requestHistory,
  validateRange,
}

/** Statements stay well below D1's 100 KB SQL limit. */
const CHUNK_BYTES = 60000
const millis = (instant) => DateTime.unsafeMake(instant).epochMillis
const fail = (message) => Effect.fail(new Sp2kpError({ message }))
/** Schema failures are reported by their last two lines: the field and the reason. */
const describe = (cause) => {
  const message = cause instanceof Error ? cause.message : String(cause)
  const lines = message
    .split("\n")
    .map((line) => line.replace(/^[│└├─\s]+/, ""))
    .filter(Boolean)
  return lines.slice(-2).join(" ") || message
}

const ExistingSchema = Schema.Array(
  Schema.Struct({
    date: DateSchema,
    commodity_id: Schema.String,
    source_id: Schema.String,
    price: Schema.NullOr(Schema.Number),
    fetched_at: Schema.String,
    revision: Schema.Number,
  }),
)

export const rawFileName = (commodity, from, to) => `hnt-${commodity.variantId}-${from}_${to}.json`

/**
 * Sequential keyless requests, one per variant, for one validated range. Each response
 * is stored exactly as received, so a refused import keeps its evidence.
 */
export const fetchRange = ({ from, to, outDir, fetchedAt, fetcher = fetch, sleep = Effect.sleep }) =>
  Effect.gen(function* () {
    yield* validateRange(from, to, jakartaDate(fetchedAt))
    const files = []
    let refused = 0
    for (const [index, commodity] of SP2KP_COMMODITIES.entries()) {
      if (index > 0) yield* sleep(500)
      const envelope = yield* requestHistory({ commodity, from, to, fetchedAt, fetcher })
      const path = `${outDir}/${rawFileName(commodity, from, to)}`
      yield* writeJsonAtomic(path, envelope)
      const result = yield* Effect.either(observationsFromEnvelope(envelope, fetchedAt))
      if (result._tag === "Left") refused++
      files.push({
        path,
        commodityId: commodity.id,
        variantId: commodity.variantId,
        observations: result._tag === "Right" ? result.right.length : 0,
        ...(result._tag === "Left" ? { refused: result.left.message } : {}),
      })
    }
    return { outcome: refused === 0 ? "ok" : "refused", fetchedAt, range: { from, to }, files }
  })

const key = (row) => `${row.date}:${row.commodity_id}:${row.source_id}`

/**
 * Plan one import against a complete baseline. The SQL never touches PIHPS tables.
 * A newer or equally timestamped observation with a different price replaces the stored
 * value and is logged as a revision; older evidence is reported stale and cannot apply.
 */
export const planImport = ({ observations, existing }) =>
  Effect.gen(function* () {
    const rows = yield* Schema.decodeUnknown(Schema.Array(ObservationSchema))(observations).pipe(
      Effect.mapError((cause) => new Sp2kpError({ message: `invalid observation: ${describe(cause)}` })),
    )
    const baseline = yield* Schema.decodeUnknown(ExistingSchema)(existing).pipe(
      Effect.mapError((cause) => new Sp2kpError({ message: `invalid baseline: ${describe(cause)}` })),
    )
    const before = new Map(baseline.map((row) => [key(row), row]))
    const unique = new Map()
    for (const row of rows) {
      const previous = unique.get(key(row))
      if (previous && previous.price !== row.price) {
        return yield* fail(`input conflict for ${key(row)}: ${previous.price} and ${row.price}`)
      }
      if (!previous || millis(previous.fetched_at) < millis(row.fetched_at)) unique.set(key(row), row)
    }
    const report = { input: unique.size, inserts: 0, updates: 0, unchanged: 0, stale: 0, revisions: [], statements: 0 }
    for (const row of unique.values()) {
      const old = before.get(key(row))
      if (!old) {
        report.inserts++
        continue
      }
      if (old.price === row.price) {
        report.unchanged++
        continue
      }
      if (millis(row.fetched_at) < millis(old.fetched_at)) {
        report.stale++
        continue
      }
      report.updates++
      report.revisions.push({ key: key(row), from: old.price, to: row.price, revision: old.revision + 1 })
    }
    const sql = [
      "-- Bounded SP2KP HNT import. Only sp2kp_national_prices and sp2kp_national_revisions are written.",
      `-- Expected against the supplied baseline: ${report.inserts} inserts, ${report.updates} updates, ${report.unchanged} unchanged, ${report.stale} stale.`,
    ]
    let chunk = []
    let bytes = 0
    const flush = () => {
      if (chunk.length === 0) return
      const source = quote(`[${chunk.join(",")}]`)
      sql.push(sp2kpRevisionSql(source), sp2kpUpsertSql(source))
      chunk = []
      bytes = 0
    }
    for (const row of unique.values()) {
      const value = JSON.stringify({
        date: row.date,
        commodityId: row.commodity_id,
        sourceId: row.source_id,
        price: row.price,
        fetchedAt: row.fetched_at,
        rawRef: row.raw_ref ?? null,
      })
      if (bytes + value.length + 1 > CHUNK_BYTES) flush()
      chunk.push(value)
      bytes += value.length + 1
    }
    flush()
    report.statements = sql.filter((statement) => !statement.startsWith("--")).length
    return { report, sql: `${sql.join("\n")}\n` }
  })
