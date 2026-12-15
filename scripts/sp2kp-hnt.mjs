import { Data, DateTime, Effect, Schema } from 'effect'
import { SP2KP_COMMODITIES, SP2KP_METHOD_FROM, SP2KP_SOURCE_ID } from '../src/data/sp2kp-catalog.ts'
import { addIsoDays } from '../src/lib/civil-date.ts'
import { DateSchema, SourceCheckTimestampSchema, io, writeJsonAtomic } from './pihps-scrape.mjs'
import { quote } from './price-import.mjs'

/** Public, keyless endpoint the SP2KP dashboard itself calls for the national HNT series. */
export const SP2KP_HISTORY_URL = 'https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series'
/** One request per variant. The gateway allows 100 requests per minute. */
export const MAX_RANGE_DAYS = 366
/** Statements stay well below D1's 100 KB SQL limit. */
const CHUNK_BYTES = 60000
const JAKARTA = DateTime.zoneUnsafeMakeNamed('Asia/Jakarta')
const Price = Schema.Number.pipe(Schema.finite(), Schema.int(), Schema.positive())

export class Sp2kpError extends Data.TaggedError('Sp2kpError') {}

const fail = (message) => Effect.fail(new Sp2kpError({ message }))
/** Schema failures are reported by their last two lines: the field and the reason. */
const describe = (cause) => {
  const message = cause instanceof Error ? cause.message : String(cause)
  const lines = message.split('\n').map((line) => line.replace(/^[│└├─\s]+/, '')).filter(Boolean)
  return lines.slice(-2).join(' ') || message
}
const millis = (instant) => DateTime.unsafeMake(instant).epochMillis

export const jakartaDate = (instant) => DateTime.formatIsoDate(DateTime.setZone(DateTime.unsafeMake(instant), JAKARTA))

export const validateRange = (from, to, today) => Effect.gen(function* () {
  if (Schema.decodeUnknownEither(Schema.Tuple(DateSchema, DateSchema))([from, to])._tag === 'Left') {
    return yield* fail('explicit valid inclusive range --from YYYY-MM-DD --to YYYY-MM-DD required')
  }
  if (from > to) return yield* fail(`range starts after it ends (${from} > ${to})`)
  if (from < SP2KP_METHOD_FROM) return yield* fail(`range starts before the HNT method date ${SP2KP_METHOD_FROM}`)
  if (to > today) return yield* fail(`range ends after today (${today})`)
  if (addIsoDays(from, MAX_RANGE_DAYS - 1) < to) return yield* fail(`range is longer than ${MAX_RANGE_DAYS} days`)
})

const RawEnvelopeSchema = Schema.Struct({
  source: Schema.Literal(SP2KP_SOURCE_ID),
  endpoint: Schema.String,
  variantId: Schema.Number.pipe(Schema.int(), Schema.positive()),
  commodityId: Schema.Literal(...SP2KP_COMMODITIES.map((commodity) => commodity.id)),
  unit: Schema.Literal('kg'),
  fetchedAt: SourceCheckTimestampSchema,
  request: Schema.Struct({ from: DateSchema, to: DateSchema }),
  rawRef: Schema.String,
  response: Schema.Unknown,
}).pipe(Schema.filter((raw) => SP2KP_COMMODITIES.some((commodity) =>
  commodity.id === raw.commodityId && commodity.variantId === raw.variantId && commodity.unit === raw.unit)))

const ResponseSchema = Schema.Struct({
  status: Schema.Literal('success'),
  message: Schema.String,
  data: Schema.Array(Schema.Struct({ tanggal_data: DateSchema, harga: Price })),
})

export const ObservationSchema = Schema.Struct({
  date: DateSchema,
  commodity_id: Schema.Literal(...SP2KP_COMMODITIES.map((commodity) => commodity.id)),
  source_id: Schema.Literal(SP2KP_SOURCE_ID),
  price: Price,
  fetched_at: SourceCheckTimestampSchema,
  raw_ref: Schema.optional(Schema.NullOr(Schema.String)),
})

const ExistingSchema = Schema.Array(Schema.Struct({
  date: DateSchema,
  commodity_id: Schema.String,
  source_id: Schema.String,
  price: Schema.NullOr(Schema.Number),
  fetched_at: Schema.String,
  revision: Schema.Number,
}))

export const rawFileName = (commodity, from, to) => `hnt-${commodity.variantId}-${from}_${to}.json`

/**
 * Two sequential keyless requests, one per variant, for one validated range. Each response
 * is stored exactly as received, so a refused import keeps its evidence.
 */
export const fetchRange = ({ from, to, outDir, fetchedAt, fetcher = fetch, sleep = Effect.sleep }) => Effect.gen(function* () {
  yield* validateRange(from, to, jakartaDate(fetchedAt))
  const files = []
  let refused = 0
  for (const [index, commodity] of SP2KP_COMMODITIES.entries()) {
    if (index > 0) yield* sleep(500)
    const envelope = yield* requestHistory({ commodity, from, to, fetchedAt, fetcher })
    const path = `${outDir}/${rawFileName(commodity, from, to)}`
    yield* writeJsonAtomic(path, envelope)
    const result = yield* Effect.either(observationsFromEnvelope(envelope, fetchedAt))
    if (result._tag === 'Left') refused++
    files.push({
      path,
      commodityId: commodity.id,
      variantId: commodity.variantId,
      observations: result._tag === 'Right' ? result.right.length : 0,
      ...(result._tag === 'Left' ? { refused: result.left.message } : {}),
    })
  }
  return { outcome: refused === 0 ? 'ok' : 'refused', fetchedAt, range: { from, to }, files }
})

/**
 * One public request for one variant. No credentials, no Referer, no retry: a failed
 * request is reported and the next run is explicit.
 */
export const requestHistory = ({ commodity, from, to, fetchedAt, fetcher = fetch }) => Effect.gen(function* () {
  const url = new URL(SP2KP_HISTORY_URL)
  url.searchParams.set('tanggal_start', from)
  url.searchParams.set('tanggal_end', to)
  url.searchParams.set('variant_id', String(commodity.variantId))
  const response = yield* io(() => fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'monitor-pangan/0.1.0' } })).pipe(
    Effect.mapError((cause) => new Sp2kpError({ message: `SP2KP request failed: ${describe(cause)}` })),
  )
  if (!response.ok) return yield* fail(`SP2KP request failed: HTTP ${response.status}`)
  const body = yield* io(() => response.json()).pipe(
    Effect.mapError(() => new Sp2kpError({ message: 'SP2KP response is not JSON' })),
  )
  return {
    source: SP2KP_SOURCE_ID,
    endpoint: url.toString(),
    variantId: commodity.variantId,
    commodityId: commodity.id,
    unit: commodity.unit,
    fetchedAt,
    request: { from, to },
    rawRef: `${SP2KP_SOURCE_ID}:${commodity.variantId}:${from}..${to}:${fetchedAt}`,
    response: body,
  }
})

/**
 * Parse at the boundary: one stored response becomes validated Rp/kg observations or a
 * structured failure. A missing day is simply absent, never zero. A replay is held to the
 * rules a fetch is held to, against `now`: the clock of the replay, never the file's own.
 */
export const observationsFromEnvelope = (envelope, now) => Effect.gen(function* () {
  const raw = yield* Schema.decodeUnknown(RawEnvelopeSchema)(envelope).pipe(
    Effect.mapError((cause) => new Sp2kpError({ message: `malformed raw file: ${describe(cause)}` })),
  )
  const response = yield* Schema.decodeUnknown(ResponseSchema)(raw.response).pipe(
    Effect.mapError((cause) => new Sp2kpError({ message: `malformed SP2KP response: ${describe(cause)}` })),
  )
  if (millis(raw.fetchedAt) > millis(now)) return yield* fail(`evidence fetched at ${raw.fetchedAt} is after the clock ${now}`)
  yield* validateRange(raw.request.from, raw.request.to, jakartaDate(now))
  const fetchedDate = jakartaDate(raw.fetchedAt)
  const prices = new Map()
  for (const point of response.data) {
    const date = point.tanggal_data
    if (date < raw.request.from || date > raw.request.to) {
      return yield* fail(`observation ${date} is outside the requested range ${raw.request.from}..${raw.request.to}`)
    }
    if (date > fetchedDate) return yield* fail(`observation ${date} is after the fetch date ${fetchedDate}`)
    const seen = prices.get(date)
    if (seen != null && seen !== point.harga) return yield* fail(`conflicting duplicate observation for ${date}`)
    prices.set(date, point.harga)
  }
  return [...prices]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([date, price]) => ({
      date,
      commodity_id: raw.commodityId,
      source_id: SP2KP_SOURCE_ID,
      price,
      fetched_at: raw.fetchedAt,
      raw_ref: raw.rawRef,
    }))
})

const key = (row) => `${row.date}:${row.commodity_id}:${row.source_id}`

const revisionStatement = (rows) => `INSERT INTO sp2kp_national_revisions (date, commodity_id, source_id, revision, price, fetched_at, raw_ref)
SELECT json_extract(value, '$.date'), json_extract(value, '$.commodityId'), json_extract(value, '$.sourceId'),
  COALESCE((SELECT p.revision FROM sp2kp_national_prices p
    WHERE p.date = json_extract(value, '$.date') AND p.commodity_id = json_extract(value, '$.commodityId') AND p.source_id = json_extract(value, '$.sourceId')), 0) + 1,
  json_extract(value, '$.price'), json_extract(value, '$.fetchedAt'), json_extract(value, '$.rawRef')
FROM json_each(${quote(`[${rows.join(',')}]`)})
WHERE NOT EXISTS (SELECT 1 FROM sp2kp_national_prices p
  WHERE p.date = json_extract(value, '$.date') AND p.commodity_id = json_extract(value, '$.commodityId') AND p.source_id = json_extract(value, '$.sourceId')
    AND (p.price = json_extract(value, '$.price') OR julianday(p.fetched_at) > julianday(json_extract(value, '$.fetchedAt'))))
ON CONFLICT (date, commodity_id, source_id, revision) DO NOTHING;`

const upsertStatement = (rows) => `INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at, revision, raw_ref)
SELECT json_extract(value, '$.date'), json_extract(value, '$.commodityId'), json_extract(value, '$.sourceId'),
  json_extract(value, '$.price'), json_extract(value, '$.fetchedAt'), 1, json_extract(value, '$.rawRef')
FROM json_each(${quote(`[${rows.join(',')}]`)}) WHERE true
ON CONFLICT (date, commodity_id, source_id) DO UPDATE SET
  price = excluded.price, fetched_at = excluded.fetched_at, raw_ref = excluded.raw_ref,
  revision = sp2kp_national_prices.revision + 1
WHERE sp2kp_national_prices.price <> excluded.price
  AND julianday(excluded.fetched_at) >= julianday(sp2kp_national_prices.fetched_at);`

/**
 * Plan one import against a complete baseline. The SQL never touches PIHPS tables.
 * A newer or equally timestamped observation with a different price replaces the stored
 * value and is logged as a revision; older evidence is reported stale and cannot apply.
 */
export const planImport = ({ observations, existing }) => Effect.gen(function* () {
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
    if (!old) { report.inserts++; continue }
    if (old.price === row.price) { report.unchanged++; continue }
    if (millis(row.fetched_at) < millis(old.fetched_at)) { report.stale++; continue }
    report.updates++
    report.revisions.push({ key: key(row), from: old.price, to: row.price, revision: old.revision + 1 })
  }
  const sql = [
    '-- Bounded SP2KP HNT import. Only sp2kp_national_prices and sp2kp_national_revisions are written.',
    `-- Expected against the supplied baseline: ${report.inserts} inserts, ${report.updates} updates, ${report.unchanged} unchanged, ${report.stale} stale.`,
  ]
  let chunk = []
  let bytes = 0
  const flush = () => {
    if (chunk.length === 0) return
    sql.push(revisionStatement(chunk), upsertStatement(chunk))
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
  report.statements = sql.filter((statement) => !statement.startsWith('--')).length
  return { report, sql: `${sql.join('\n')}\n` }
})
