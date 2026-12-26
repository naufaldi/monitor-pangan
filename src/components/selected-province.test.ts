import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { PriceTable } from "./PriceTable.tsx"
import { SelectedProvinceSummary } from "./SelectedProvinceSummary.tsx"

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const rows = [
  { regionCode: "62", name: "Kalimantan Tengah", price: 19950 },
  { regionCode: "91", name: "Papua", price: 19250 },
  { regionCode: "95", name: "Papua Pegunungan", price: null },
  { regionCode: "11", name: "Aceh", price: 15700 },
]

function table(selectedCode: string, price: number | null, name: string): string {
  return renderToStaticMarkup(
    createElement(PriceTable, {
      commodityName: "Beras",
      date: "2026-09-16",
      rows,
      unit: "kg",
      average: 16350,
      selectedCode,
      onSelect: () => {},
      selectedDetail: createElement(SelectedProvinceSummary, {
        provinceName: name,
        price,
        average: 16350,
        unit: "kg",
        date: "2026-09-16",
        action: createElement("a", { href: `/tren?provinsi=${selectedCode}` }, `Lihat tren ${name}`),
      }),
    }),
  )
}

it.effect("shows the selected province result and trend link directly under its table row", () =>
  Effect.sync(() => {
    const text = visibleText(table("91", 19250, "Papua"))
    assert.include(
      text,
      "Papua Rp 19.250/kg vs nasional +17,7% +17,7% Papua · Rp 19.250/kg Rp 2.900/kg di atas rata-rata nasional Lihat tren Papua Aceh",
    )
    assert.strictEqual(text.match(/Lihat tren/g)?.length, 1)
  }),
)

it.effect("says there is no price for a selected province without inventing a comparison", () =>
  Effect.sync(() => {
    const text = visibleText(table("95", null, "Papua Pegunungan"))
    assert.include(
      text,
      "Papua Pegunungan Tidak ada data — Papua Pegunungan · Tidak ada data pada 16 Sep 2026 Lihat tren Papua Pegunungan",
    )
    assert.notInclude(text, "Rp 0")
    assert.notInclude(text, "rata-rata nasional")
  }),
)
