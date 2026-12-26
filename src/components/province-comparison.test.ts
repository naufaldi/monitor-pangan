import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { COMMODITIES } from "#/data/catalog.ts"
import type { Snapshot } from "#/data/provider.ts"
import { ProvinceComparison, type ProvinceComparisonRow } from "./ProvinceComparison.tsx"

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const commodity = (id: string) => COMMODITIES.find((item) => item.id === id)!
const ready = (id: string, date: string): ProvinceComparisonRow["current"] => ({
  status: "ready",
  snapshot: {
    date,
    commodity: commodity(id),
    nationalAvg: null,
    pricedCount: 31,
    rows: Array.from({ length: 38 }),
  } as unknown as Snapshot,
})

const row = (
  id: string,
  price: number | null,
  national: number | null,
  previousPrice: number | null,
): ProvinceComparisonRow => ({
  commodity: commodity(id),
  current: ready(id, "2026-09-16"),
  previous: ready(id, "2026-09-15"),
  price,
  national,
  previousPrice,
  nationalPct: price != null && national != null ? ((price - national) / national) * 100 : null,
  changePct: price != null && previousPrice != null ? ((price - previousPrice) / previousPrice) * 100 : null,
})

const render = (rows: ProvinceComparisonRow[]) =>
  visibleText(
    renderToStaticMarkup(
      createElement(ProvinceComparison, {
        rows,
        provinceName: "Kepulauan Bangka Belitung",
        date: "2026-09-16",
        previousDate: "2026-09-15",
        actions: (item: ProvinceComparisonRow) => createElement("a", { href: `#${item.commodity.id}` }, "Peta"),
      }),
    ),
  )

it.effect("national column names the reference in words instead of a movement glyph", () =>
  Effect.sync(() => {
    const text = render([row("beras", 15750, 16350, 15750), row("minyak-goreng", 20700, 23100, 20700)])
    assert.include(text, "Rp 600/kg di bawah rata-rata nasional (-3,7%)")
    assert.include(text, "Rp 2.400/liter di bawah rata-rata nasional (-10,4%)")
    assert.include(text, "Nasional Rp 16.350/kg")
    assert.notInclude(text, "▼ -3,7%")
  }),
)

it.effect("missing province prices keep their unit and never read as zero", () =>
  Effect.sync(() => {
    const text = render([row("minyak-goreng", null, 23100, null)])
    assert.include(text, "Tidak ada data")
    assert.include(text, "harga per liter")
    assert.include(text, "Belum ada harga provinsi")
    assert.notInclude(text, "Rp 0")
  }),
)

it.effect("each row names its commodity, change window and province actions", () =>
  Effect.sync(() => {
    const text = render([row("cabai-merah", 64750, 63300, 61650)])
    assert.include(text, "Cabai Merah")
    assert.include(text, "Kepulauan Bangka Belitung")
    assert.include(text, "▲ +5,0%")
    assert.include(text, "Dari Rp 61.650/kg")
    assert.include(text, "Peta")
  }),
)
