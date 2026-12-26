import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { COMMODITIES } from "#/data/catalog.ts"
import type { Snapshot } from "#/data/provider.ts"
import { noPairCopy, previousSurveyDate, surveyChange } from "./previous-survey.ts"

const beras = COMMODITIES.find((c) => c.id === "beras")!
const minyak = COMMODITIES.find((c) => c.id === "minyak-goreng")!

function snap(
  date: string,
  prices: Record<string, number | null>,
  nationalAvg: number | null,
  commodity = beras,
): Snapshot {
  const rows = Object.entries(prices).map(([regionCode, price]) => ({ regionCode, price }))
  return { date, commodity, nationalAvg, pricedCount: rows.filter((r) => r.price != null).length, rows }
}

const official = (date: string) => date >= "2026-08-07"
const dates = ["2026-09-10", "2026-09-11", "2026-09-14", "2026-09-15", "2026-09-16"]

it.effect("previous survey is the preceding survey date, so Monday compares with Friday", () =>
  Effect.sync(() => {
    assert.strictEqual(previousSurveyDate(dates, "2026-09-14"), "2026-09-11")
    assert.strictEqual(previousSurveyDate(dates, "2026-09-16"), "2026-09-15")
    assert.isNull(previousSurveyDate(dates, "2026-09-10"))
    assert.isNull(previousSurveyDate(dates, "2026-09-13"))
  }),
)

it.effect("pairs the same scope and unit across two official surveys", () =>
  Effect.sync(() => {
    const now = snap("2026-09-16", { "11": 37000, "62": 36700 }, 36850)
    const prev = snap("2026-09-15", { "11": 37400, "62": 37100 }, 37250)
    const national = surveyChange(now, null, { status: "ready", snapshot: prev }, official)
    assert.deepInclude(national, { kind: "pair", prevDate: "2026-09-15", rp: -400, direction: "down" })
    assert.deepStrictEqual(national.kind === "pair" ? national.coverage : null, { now: 2, prev: 2 })
    const province = surveyChange(now, "62", { status: "ready", snapshot: prev }, official)
    assert.deepInclude(province, { kind: "pair", rp: -400 })
  }),
)

it.effect("never borrows national when the province had no price on the previous survey", () =>
  Effect.sync(() => {
    const now = snap("2026-09-16", { "11": 37000, "95": 30000 }, 33500)
    const prev = snap("2026-09-15", { "11": 37400, "95": null }, 37400)
    const change = surveyChange(now, "95", { status: "ready", snapshot: prev }, official)
    assert.deepStrictEqual(change, { kind: "none", reason: "missing", prevDate: "2026-09-15" })
    assert.strictEqual(
      noPairCopy(change.kind === "none" ? change : null!, "Papua Pegunungan"),
      "Belum ada pembanding · tidak ada harga Papua Pegunungan pada 15 Sep 2026",
    )
  }),
)

it.effect(
  "keeps the current price without a comparison while loading, after a failure, on the earliest date and for sample data",
  () =>
    Effect.sync(() => {
      const now = snap("2026-09-16", { "11": 37000 }, 37000)
      assert.deepStrictEqual(surveyChange(now, null, { status: "loading", date: "2026-09-15" }, official), {
        kind: "pending",
        prevDate: "2026-09-15",
      })
      const failed = surveyChange(now, null, { status: "error", date: "2026-09-15" }, official)
      assert.deepStrictEqual(failed, { kind: "none", reason: "failed", prevDate: "2026-09-15" })
      assert.strictEqual(
        noPairCopy(failed.kind === "none" ? failed : null!, "Nasional"),
        "Belum ada pembanding · survei 15 Sep 2026 gagal dimuat",
      )
      const earliest = surveyChange(now, null, { status: "none" }, official)
      assert.deepStrictEqual(earliest, { kind: "none", reason: "earliest", prevDate: null })
      const sampleNow = snap("2026-01-05", { "11": 37000 }, 37000)
      const prevSample = snap("2026-01-02", { "11": 36000 }, 36000)
      assert.deepStrictEqual(surveyChange(sampleNow, null, { status: "ready", snapshot: prevSample }, official), {
        kind: "none",
        reason: "sample",
        prevDate: "2026-01-02",
      })
      const officialNowSamplePrev = snap("2026-08-06", { "11": 36000 }, 36000)
      assert.deepStrictEqual(
        surveyChange(
          snap("2026-08-07", { "11": 37000 }, 37000),
          null,
          { status: "ready", snapshot: officialNowSamplePrev },
          official,
        ),
        { kind: "none", reason: "sample", prevDate: "2026-08-06" },
      )
    }),
)

it.effect("refuses a previous snapshot for another commodity or date instead of comparing it", () =>
  Effect.sync(() => {
    const now = snap("2026-09-16", { "11": 37000 }, 37000)
    const otherCommodity = snap("2026-09-15", { "11": 23000 }, 23000, minyak)
    assert.deepInclude(surveyChange(now, null, { status: "ready", snapshot: otherCommodity }, official), {
      kind: "none",
      reason: "failed",
    })
  }),
)
