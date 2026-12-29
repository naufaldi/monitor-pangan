import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { nationalComparison, nationalComparisonText } from "#/lib/national-comparison.ts"
import { tableCoverage } from "./PriceTable.tsx"
import { ProvincePanel } from "./ProvincePanel.tsx"

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const panel = (price: number | null, unit: "kg" | "liter" = "kg") =>
  visibleText(
    renderToStaticMarkup(
      createElement(ProvincePanel, {
        commodityName: "Beras",
        provinceName: "Kalimantan Tengah",
        price,
        average: 16350,
        min: 13900,
        max: 19950,
        unit,
        date: "2026-09-16",
      }),
    ),
  )

it.effect("names a province above the national mean in rupiah, not as a rise", () =>
  Effect.sync(() => {
    const text = panel(19950)
    assert.include(text, "Rp 19.950/kg")
    assert.include(text, "Rp 3.600/kg di atas rata-rata nasional")
    assert.include(text, "+22,0% vs rata-rata nasional Rp 16.350/kg")
    for (const glyph of ["▲", "▼"]) assert.notInclude(text, glyph)
    assert.notInclude(text, "Naik")
  }),
)

it.effect("words below, equal and per-liter comparisons without inventing a gap", () =>
  Effect.sync(() => {
    assert.include(panel(16300), "Rp 50/kg di bawah rata-rata nasional")
    assert.include(panel(16350), "Sama dengan rata-rata nasional")
    assert.include(panel(16355), "Setara rata-rata nasional (selisih +Rp 5/kg)")
    assert.include(panel(17350, "liter"), "Rp 1.000/liter di atas rata-rata nasional")
    const missing = panel(null)
    assert.include(missing, "Tidak ada data")
    assert.notInclude(missing, "rata-rata nasional")
    assert.notInclude(missing, "vs nasional")
    assert.notInclude(missing, "Termurah")
    assert.notInclude(missing, "Rp 0")
    assert.isNull(nationalComparison(19950, null))
    assert.isNull(nationalComparison(19950, 0))
    assert.isNull(nationalComparison(null, 16350))
    assert.strictEqual(
      nationalComparisonText(nationalComparison(13900, 16350)!, "kg"),
      "Rp 2.450/kg di bawah rata-rata nasional",
    )
  }),
)

it.effect("counts priced provinces separately from rows shown, scoped to the search", () =>
  Effect.sync(() => {
    const rows = [
      { regionCode: "62", name: "Kalimantan Tengah", price: 19950 },
      { regionCode: "63", name: "Kalimantan Selatan", price: 19550 },
      { regionCode: "91", name: "Papua", price: null },
    ]
    assert.strictEqual(tableCoverage(rows, 3), "3 provinsi ditampilkan · 2 ada harga")
    assert.strictEqual(tableCoverage(rows.slice(0, 2), 3), "2 dari 3 provinsi ditampilkan · 2 ada harga")
    assert.strictEqual(tableCoverage([], 3), "0 dari 3 provinsi ditampilkan · 0 ada harga")
  }),
)
