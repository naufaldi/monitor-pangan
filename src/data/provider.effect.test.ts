import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { PriceDataService, getSnapshot, getTrend } from "./provider.effect.ts"

const Live = PriceDataService.Live

it.effect("trend queries preserve resolution, commodity and province selection", () =>
  Effect.gen(function* () {
    for (const resolution of ["day", "week", "month"] as const) {
      const range = { from: "2026-09-01", to: "2026-09-16", resolution }
      const viaEffect = yield* getTrend("cabai-merah", "32", range).pipe(Effect.provide(Live))
      assert.deepStrictEqual(viaEffect.range, range)
      assert.strictEqual(viaEffect.commodity.id, "cabai-merah")
      assert.ok(viaEffect.selected?.length)
      if (resolution === "day") {
        assert.deepStrictEqual(viaEffect.selected.at(-1), { date: "2026-09-16", price: 50250 })
      }
    }
    const national = yield* getTrend("beras").pipe(Effect.provide(Live))
    assert.strictEqual(national.commodity.id, "beras")
    assert.isNull(national.selected)
    assert.ok(national.national.length > 0)
  }),
)

it.effect("snapshot fails typed on unknown date", () =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(getSnapshot("1900-01-01", "beras").pipe(Effect.provide(Live)))
    assert.strictEqual(failure._tag, "UnknownDateError")
  }),
)

it.effect("metadata-only historical snapshot preserves absence through Effect", () =>
  Effect.gen(function* () {
    const snapshot = yield* getSnapshot("2017-03-27", "beras").pipe(Effect.provide(Live))
    assert.strictEqual(snapshot.nationalAvg, null)
    assert.strictEqual(snapshot.pricedCount, 0)
  }),
)

it.effect("snapshot and trend fail typed on unknown commodity", () =>
  Effect.gen(function* () {
    const snapshotFailure = yield* Effect.flip(getSnapshot("2026-09-16", "nope").pipe(Effect.provide(Live)))
    assert.strictEqual(snapshotFailure._tag, "UnknownCommodityError")
    const trendFailure = yield* Effect.flip(getTrend("nope").pipe(Effect.provide(Live)))
    assert.strictEqual(trendFailure._tag, "UnknownCommodityError")
  }),
)
