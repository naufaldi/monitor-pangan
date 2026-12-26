import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import type { TrendPoint } from "#/data/provider.ts"
import { chartStrip } from "./chart-summary.ts"
import { formatSeriesRange } from "./format.ts"
import { changeCopy, priceTagCopy } from "./price-tag.ts"
import { INITIAL_SETTLE, nextSettle } from "./settled-change.ts"

const pts = (rows: Array<[string, number]>): TrendPoint[] => rows.map(([date, price]) => ({ date, price }))

it.effect("words flat changes as stable and keeps a nonzero amount exact", () =>
  Effect.sync(() => {
    assert.strictEqual(changeCopy({ pct: 0, rp: 0, direction: "flat" }, "kg"), "Relatif stabil (0,0%)")
    assert.strictEqual(changeCopy({ pct: 0.03, rp: 5, direction: "flat" }, "kg"), "Relatif stabil · +Rp 5/kg (0,0%)")
    assert.strictEqual(changeCopy({ pct: 5.7, rp: 3400, direction: "up" }, "kg"), "Naik Rp 3.400/kg (+5,7%)")
  }),
)

it.effect("dates the window from the first and last observed points, skipping gaps", () =>
  Effect.sync(() => {
    const copy = priceTagCopy(
      chartStrip(
        pts([
          ["2026-07-01", 0],
          ["2026-07-05", 14000],
          ["2026-08-02", 0],
          ["2026-09-06", 14200],
        ]),
      ),
      "kg",
      "week",
      "Beras · Nasional",
    )
    assert.strictEqual(copy?.period, "5 Jul – 6 Sep 2026 · 2 rata-rata mingguan")
    assert.strictEqual(
      copy?.announcement,
      "Beras · Nasional: Rp 14.200/kg. Naik Rp 200/kg (+1,4%). 5 Jul – 6 Sep 2026 · 2 rata-rata mingguan",
    )
    assert.isNull(priceTagCopy(chartStrip(pts([["2026-07-01", 0]])), "kg", "day", "Beras · Nasional"))
  }),
)

it.effect("labels monthly averages by calendar month, not a survey date", () =>
  Effect.sync(() => {
    assert.strictEqual(formatSeriesRange("2017-04-01", "2026-09-01", "month"), "Apr 2017 – Sep 2026")
    assert.strictEqual(formatSeriesRange("2026-04-01", "2026-09-01", "month"), "Apr – Sep 2026")
    assert.strictEqual(formatSeriesRange("2025-12-29", "2026-01-05", "day"), "29 Des 2025 – 5 Jan 2026")
    assert.strictEqual(formatSeriesRange("2026-09-16", "2026-09-16", "day"), "16 Sep 2026")
  }),
)

it.effect("animates only a resolved change of selection, never mount, loading or refresh", () =>
  Effect.sync(() => {
    const mounted = nextSettle(INITIAL_SETTLE, "beras||all")
    assert.isFalse(mounted.animate)
    assert.strictEqual(nextSettle(mounted, "beras||all"), mounted)
    const changed = nextSettle(mounted, "bawang-merah||all")
    assert.deepStrictEqual(changed, { key: "bawang-merah||all", animate: true })
    const loading = nextSettle(changed, null)
    assert.isFalse(loading.animate)
    assert.isFalse(nextSettle(loading, "bawang-merah||all").animate)
    assert.isTrue(nextSettle(loading, "cabai-merah||all").animate)
  }),
)
