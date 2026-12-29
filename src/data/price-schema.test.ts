import { Effect, Either, Schema } from "effect"
import { assert, it } from "@effect/vitest"
import { provider } from "./provider.ts"
import { decodeSnapshot, decodeTrendSeries } from "./price-schema.ts"
import { FreshPayloadSchema } from "./fresh-payload.ts"

it.effect("rejects invalid external fresh observations before overlay application", () =>
  Effect.gen(function* () {
    for (const price of [0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const result = yield* Effect.either(
        Schema.decodeUnknown(FreshPayloadSchema)({
          latestDate: "2026-09-28",
          dates: ["2026-09-28"],
          prices: { "2026-09-28:beras:31": price },
        }),
      )
      assert.ok(Either.isLeft(result))
    }
  }),
)

it.effect("decodes a provider trend series", () =>
  Effect.gen(function* () {
    const series = provider.trend("beras", "31")
    const decoded = yield* decodeTrendSeries(series)
    assert.strictEqual(decoded.national.length, series.national.length)
    assert.strictEqual(decoded.direction, series.direction)
  }),
)

it.effect("rejects contradictory snapshot summaries", () =>
  Effect.gen(function* () {
    const base = provider.snapshot("2026-09-16", "beras")
    const contradictions = [
      { rows: [{ regionCode: "31", price: null }], nationalAvg: 0, pricedCount: 0 },
      { rows: [{ regionCode: "31", price: 16950 }], nationalAvg: null, pricedCount: 1 },
      { rows: [{ regionCode: "31", price: 16950 }], nationalAvg: 16950, pricedCount: 0 },
      { rows: [{ regionCode: "31", price: 16950 }], nationalAvg: 17000, pricedCount: 1 },
    ]
    for (const fields of contradictions) {
      const result = yield* Effect.either(decodeSnapshot({ ...base, ...fields }))
      assert.ok(Either.isLeft(result))
    }
  }),
)

it.effect("rejects non-finite zero and negative external prices", () =>
  Effect.gen(function* () {
    const base = provider.snapshot("2026-09-16", "beras")
    for (const price of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -100]) {
      const result = yield* Effect.either(
        decodeSnapshot({
          ...base,
          nationalAvg: null,
          pricedCount: 0,
          rows: [{ regionCode: "31", price }],
        }),
      )
      assert.ok(Either.isLeft(result))
    }
  }),
)

it.effect("rejects a trend series with an unknown direction", () =>
  Effect.gen(function* () {
    const series = provider.trend("beras")
    const failure = yield* Effect.flip(decodeTrendSeries({ ...series, direction: "sideways" }))
    assert.strictEqual(failure._tag, "ParseError")
  }),
)
