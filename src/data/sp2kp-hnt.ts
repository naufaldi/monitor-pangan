import { Data, DateTime, Effect, Either, Schema } from "effect"
import { addIsoDays } from "../lib/civil-date.ts"
import { IsoTimestampSchema } from "./health-schema.ts"
import { CivilDateSchema } from "./price-schema.ts"
import { SP2KP_COMMODITIES, SP2KP_METHOD_FROM, SP2KP_SOURCE_ID, type Sp2kpCommodity } from "./sp2kp-catalog.ts"

/** Public, keyless endpoint the SP2KP dashboard itself calls for the national HNT series. */
export const SP2KP_HISTORY_URL = "https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series"
/** One request per variant. The gateway allows 100 requests per minute. */
export const MAX_RANGE_DAYS = 366
/** Generous per-request budget so a stalled SP2KP response cannot consume the cron wall clock. */
export const SP2KP_FETCH_TIMEOUT_MS = 60_000

const JAKARTA = DateTime.zoneUnsafeMakeNamed("Asia/Jakarta")
const Price = Schema.Number.pipe(Schema.finite(), Schema.int(), Schema.positive())

export class Sp2kpError extends Data.TaggedError("Sp2kpError")<{
  readonly message: string
}> {}

const fail = (message: string) => Effect.fail(new Sp2kpError({ message }))
/** Schema failures are reported by their last two lines: the field and the reason. */
const describe = (cause: unknown) => {
  const message = cause instanceof Error ? cause.message : String(cause)
  const lines = message
    .split("\n")
    .map((line) => line.replace(/^[│└├─\s]+/, ""))
    .filter(Boolean)
  return lines.slice(-2).join(" ") || message
}
const millis = (instant: string) => DateTime.unsafeMake(instant).epochMillis
const CommodityIdSchema = Schema.String.pipe(
  Schema.filter((id) => SP2KP_COMMODITIES.some((commodity) => commodity.id === id)),
)

export const jakartaDate = (instant: string) =>
  DateTime.formatIsoDate(DateTime.setZone(DateTime.unsafeMake(instant), JAKARTA))

export const validateRange = (from: string | undefined, to: string | undefined, today: string) =>
  Effect.gen(function* () {
    const decoded = Schema.decodeUnknownEither(Schema.Tuple(CivilDateSchema, CivilDateSchema))([from, to])
    if (Either.isLeft(decoded)) {
      return yield* fail("explicit valid inclusive range --from YYYY-MM-DD --to YYYY-MM-DD required")
    }
    const [start, end] = decoded.right
    if (start > end) return yield* fail(`range starts after it ends (${start} > ${end})`)
    if (start < SP2KP_METHOD_FROM) return yield* fail(`range starts before the HNT method date ${SP2KP_METHOD_FROM}`)
    if (end > today) return yield* fail(`range ends after today (${today})`)
    if (addIsoDays(start, MAX_RANGE_DAYS - 1) < end) return yield* fail(`range is longer than ${MAX_RANGE_DAYS} days`)
  })

const RawEnvelopeSchema = Schema.Struct({
  source: Schema.Literal(SP2KP_SOURCE_ID),
  endpoint: Schema.String,
  variantId: Schema.Number.pipe(Schema.int(), Schema.positive()),
  commodityId: CommodityIdSchema,
  unit: Schema.Literal("kg"),
  fetchedAt: IsoTimestampSchema,
  request: Schema.Struct({ from: CivilDateSchema, to: CivilDateSchema }),
  rawRef: Schema.String,
  response: Schema.Unknown,
}).pipe(
  Schema.filter((raw) =>
    SP2KP_COMMODITIES.some(
      (commodity) =>
        commodity.id === raw.commodityId && commodity.variantId === raw.variantId && commodity.unit === raw.unit,
    ),
  ),
)

const ResponseSchema = Schema.Struct({
  status: Schema.Literal("success"),
  message: Schema.String,
  data: Schema.Array(Schema.Struct({ tanggal_data: CivilDateSchema, harga: Price })),
})

export const ObservationSchema = Schema.Struct({
  date: CivilDateSchema,
  commodity_id: CommodityIdSchema,
  source_id: Schema.Literal(SP2KP_SOURCE_ID),
  price: Price,
  fetched_at: IsoTimestampSchema,
  raw_ref: Schema.optional(Schema.NullOr(Schema.String)),
})

export type Sp2kpObservation = typeof ObservationSchema.Type

/**
 * One public request for one variant. No credentials, no Referer, no retry: a failed
 * request is reported and the next run is explicit.
 */
export const requestHistory = ({
  commodity,
  from,
  to,
  fetchedAt,
  fetcher = fetch,
}: {
  readonly commodity: Sp2kpCommodity
  readonly from: string
  readonly to: string
  readonly fetchedAt: string
  readonly fetcher?: typeof fetch
}) =>
  Effect.gen(function* () {
    const url = new URL(SP2KP_HISTORY_URL)
    url.searchParams.set("tanggal_start", from)
    url.searchParams.set("tanggal_end", to)
    url.searchParams.set("variant_id", String(commodity.variantId))
    const response = yield* Effect.tryPromise({
      try: () =>
        fetcher(url, {
          headers: { Accept: "application/json", "User-Agent": "monitor-pangan/0.1.0" },
          signal: AbortSignal.timeout(SP2KP_FETCH_TIMEOUT_MS),
        }),
      catch: (cause) => new Sp2kpError({ message: `SP2KP request failed: ${describe(cause)}` }),
    })
    if (!response.ok) return yield* fail(`SP2KP request failed: HTTP ${response.status}`)
    const body = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: () => new Sp2kpError({ message: "SP2KP response is not JSON" }),
    })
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
export const observationsFromEnvelope = (
  envelope: unknown,
  now: string,
): Effect.Effect<Sp2kpObservation[], Sp2kpError> =>
  Effect.gen(function* () {
    const raw = yield* Schema.decodeUnknown(RawEnvelopeSchema)(envelope).pipe(
      Effect.mapError((cause) => new Sp2kpError({ message: `malformed raw file: ${describe(cause)}` })),
    )
    const response = yield* Schema.decodeUnknown(ResponseSchema)(raw.response).pipe(
      Effect.mapError((cause) => new Sp2kpError({ message: `malformed SP2KP response: ${describe(cause)}` })),
    )
    if (millis(raw.fetchedAt) > millis(now))
      return yield* fail(`evidence fetched at ${raw.fetchedAt} is after the clock ${now}`)
    yield* validateRange(raw.request.from, raw.request.to, jakartaDate(now))
    const fetchedDate = jakartaDate(raw.fetchedAt)
    const prices = new Map<string, number>()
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
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([date, price]) => ({
        date,
        commodity_id: raw.commodityId,
        source_id: SP2KP_SOURCE_ID as "sp2kp-hnt",
        price,
        fetched_at: raw.fetchedAt,
        raw_ref: raw.rawRef,
      }))
  })

export const sp2kpRevisionSql = (
  source: string,
) => `INSERT INTO sp2kp_national_revisions (date, commodity_id, source_id, revision, price, fetched_at, raw_ref)
SELECT json_extract(value, '$.date'), json_extract(value, '$.commodityId'), json_extract(value, '$.sourceId'),
  COALESCE((SELECT p.revision FROM sp2kp_national_prices p
    WHERE p.date = json_extract(value, '$.date') AND p.commodity_id = json_extract(value, '$.commodityId') AND p.source_id = json_extract(value, '$.sourceId')), 0) + 1,
  json_extract(value, '$.price'), json_extract(value, '$.fetchedAt'), json_extract(value, '$.rawRef')
FROM json_each(${source})
WHERE NOT EXISTS (SELECT 1 FROM sp2kp_national_prices p
  WHERE p.date = json_extract(value, '$.date') AND p.commodity_id = json_extract(value, '$.commodityId') AND p.source_id = json_extract(value, '$.sourceId')
    AND (p.price = json_extract(value, '$.price') OR julianday(p.fetched_at) > julianday(json_extract(value, '$.fetchedAt'))))
ON CONFLICT (date, commodity_id, source_id, revision) DO NOTHING;`

export const sp2kpUpsertSql = (
  source: string,
) => `INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at, revision, raw_ref)
SELECT json_extract(value, '$.date'), json_extract(value, '$.commodityId'), json_extract(value, '$.sourceId'),
  json_extract(value, '$.price'), json_extract(value, '$.fetchedAt'), 1, json_extract(value, '$.rawRef')
FROM json_each(${source}) WHERE true
ON CONFLICT (date, commodity_id, source_id) DO UPDATE SET
  price = excluded.price, fetched_at = excluded.fetched_at, raw_ref = excluded.raw_ref,
  revision = sp2kp_national_prices.revision + 1
WHERE sp2kp_national_prices.price <> excluded.price
  AND julianday(excluded.fetched_at) >= julianday(sp2kp_national_prices.fetched_at);`
