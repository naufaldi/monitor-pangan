import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import type { TrendPoint } from "#/data/provider.ts"
import { chartHighlights, chartStrip } from "#/lib/chart-summary.ts"
import { ChartHighlights } from "./ChartHighlights.tsx"
import { ChartSummaryStrip } from "./ChartSummaryStrip.tsx"

const pts = (rows: Array<[string, number]>): TrendPoint[] => rows.map(([date, price]) => ({ date, price }))

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const bawangSeptember = pts([
  ["2026-09-08", 37950],
  ["2026-09-09", 37750],
  ["2026-09-10", 37650],
  ["2026-09-11", 37450],
  ["2026-09-14", 37300],
  ["2026-09-15", 37250],
  ["2026-09-16", 36850],
])

it.effect("headlines the observed window change, separate from the latest two-point move", () =>
  Effect.sync(() => {
    const tag = visibleText(
      renderToStaticMarkup(
        createElement(ChartSummaryStrip, {
          strip: chartStrip(bawangSeptember),
          unit: "kg",
          resolution: "day",
          commodityId: "bawang-merah",
          heading: "Bawang Merah · Nasional",
        }),
      ),
    )
    assert.include(tag, "Bawang Merah · Nasional")
    assert.include(tag, "Rp 36.850 /kg")
    assert.include(tag, "Turun Rp 1.100/kg (-2,9%)")
    assert.include(tag, "8–16 Sep 2026 · 7 tanggal survei")
    assert.notInclude(tag, "--")
    assert.notInclude(tag, "Rp 400")
    assert.notInclude(tag, "27 Mar 2017")

    const latest = visibleText(
      renderToStaticMarkup(
        createElement(ChartHighlights, {
          highlights: chartHighlights(bawangSeptember),
          unit: "kg",
          resolution: "day",
        }),
      ),
    )
    assert.include(latest, "Dua observasi terakhir")
    assert.include(latest, "-Rp 400/kg")
  }),
)

it.effect("prices oil per liter and words a rise without a minus sign", () =>
  Effect.sync(() => {
    const tag = visibleText(
      renderToStaticMarkup(
        createElement(ChartSummaryStrip, {
          strip: chartStrip(
            pts([
              ["2026-09-08", 23000],
              ["2026-09-16", 23100],
            ]),
          ),
          unit: "liter",
          resolution: "day",
          commodityId: "minyak-goreng",
          heading: "Minyak Goreng · Aceh",
        }),
      ),
    )
    assert.include(tag, "Rp 23.100 /liter")
    assert.include(tag, "Naik Rp 100/liter (+0,4%)")
    assert.include(tag, "8–16 Sep 2026 · 2 tanggal survei")
  }),
)

it.effect("shows one observation as a price with no invented change", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(ChartSummaryStrip, {
        strip: chartStrip(
          pts([
            ["2026-09-14", 0],
            ["2026-09-16", 13500],
          ]),
        ),
        unit: "kg",
        resolution: "day",
        commodityId: "beras",
        heading: "Beras · Papua",
      }),
    )
    const tag = visibleText(html)
    assert.include(tag, "Rp 13.500 /kg")
    assert.include(tag, "16 Sep 2026 · baru satu observasi")
    assert.notInclude(tag, "Naik")
    assert.notInclude(tag, "Turun")
    assert.notInclude(tag, "%")
    assert.notInclude(html, "animate-glyph")
  }),
)

it.effect("plays the direction cue only when a settled change asks for it", () =>
  Effect.sync(() => {
    const props = {
      strip: chartStrip(bawangSeptember),
      unit: "kg" as const,
      resolution: "day" as const,
      commodityId: "bawang-merah",
      heading: "Bawang Merah · Nasional",
    }
    assert.notInclude(renderToStaticMarkup(createElement(ChartSummaryStrip, props)), "animate-glyph")
    const settled = renderToStaticMarkup(createElement(ChartSummaryStrip, { ...props, settleKey: "bawang-merah||7d" }))
    assert.include(settled, "animate-glyph-fall")
    assert.include(settled, "motion-reduce:animate-none")
  }),
)
