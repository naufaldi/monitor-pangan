import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import {
  formatDateLong,
  formatDateShort,
  formatMonthYear,
  formatPct,
  formatRupiahAmount,
  formatSeriesDate,
  parseRupiahInput,
} from "./format.ts"

it.effect("formats positive and negative percent deltas with Indonesian grouping and rounding", () =>
  Effect.sync(() => {
    assert.strictEqual(formatPct(44.7), "+44,7%")
    assert.strictEqual(formatPct(-4.43), "-4,4%")
    assert.strictEqual(formatPct(108.25), "+108,3%")
    assert.strictEqual(formatPct(-108.25), "-108,3%")
    assert.strictEqual(formatPct(1234.5), "+1.234,5%")
  }),
)

it.effect("normalizes rounded zero percent deltas without a positive or negative sign", () =>
  Effect.sync(() => {
    assert.strictEqual(formatPct(0), "0,0%")
    assert.strictEqual(formatPct(-0), "0,0%")
    assert.strictEqual(formatPct(0.04), "0,0%")
    assert.strictEqual(formatPct(-0.04), "0,0%")
    assert.strictEqual(formatPct(0.05), "+0,1%")
    assert.strictEqual(formatPct(-0.05), "-0,1%")
  }),
)

it.effect("formats a month bucket as Indonesian Mon YYYY for long-range axes", () =>
  Effect.sync(() => {
    assert.strictEqual(formatMonthYear("2020-03-01"), "Mar 2020")
    assert.strictEqual(formatMonthYear("2026-09-01"), "Sep 2026")
    assert.strictEqual(formatMonthYear("2017-05-01"), "Mei 2017")
    assert.strictEqual(formatDateShort("2026-09-16"), "16 Sep 2026")
    assert.strictEqual(formatDateLong("2026-09-16"), "16 September 2026")
    assert.strictEqual(formatDateLong("2026-09-01"), "1 September 2026")
    assert.strictEqual(formatSeriesDate("2026-09-01", "month"), "Sep 2026")
    assert.notStrictEqual(formatSeriesDate("2026-09-01", "month"), "1 Sep 2026")
    assert.strictEqual(formatSeriesDate("2026-09-28", "day"), "28 Sep 2026")
    assert.strictEqual(formatSeriesDate("2026-09-14", "week"), "14 Sep 2026")
  }),
)

it.effect("groups typed rupiah in id-ID and keeps an integer", () =>
  Effect.sync(() => {
    assert.strictEqual(formatRupiahAmount(10000), "10.000")
    assert.strictEqual(formatRupiahAmount(1000000), "1.000.000")
    assert.strictEqual(parseRupiahInput("10000"), 10000)
    assert.strictEqual(parseRupiahInput("10.000"), 10000)
    assert.strictEqual(parseRupiahInput("Rp 10.000"), 10000)
    assert.strictEqual(parseRupiahInput(""), null)
    assert.strictEqual(parseRupiahInput("Rp "), null)
    assert.notStrictEqual(parseRupiahInput("10.000"), 10)
    assert.strictEqual(parseRupiahInput("Rp 1.200,00"), null)
    assert.strictEqual(parseRupiahInput("-1.200"), null)
    assert.strictEqual(parseRupiahInput("1.20.0"), null)
    assert.strictEqual(parseRupiahInput("10.000.001"), 10000001)
  }),
)
