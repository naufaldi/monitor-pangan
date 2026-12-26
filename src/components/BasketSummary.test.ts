import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { BasketSummary } from "./BasketSummary.tsx"
import type { BasketEstimate, BasketTotal } from "#/lib/basket.ts"

const text = (html: string) => html.replace(/<[^>]+>/g, "")

function render(
  current: BasketTotal,
  previous: BasketTotal = { status: "incomplete" },
  lines: BasketEstimate["lines"] = [],
) {
  const estimate: BasketEstimate = { lines, current, previous, selectedCount: 2, changeRp: null, changePct: null }
  return text(
    renderToStaticMarkup(createElement(BasketSummary, { estimate, date: "2026-09-16", comparisonDate: "2026-09-15" })),
  )
}

function line(
  id: string,
  name: string,
  unit: "kg" | "liter",
  quantity: BasketEstimate["lines"][number]["quantity"],
  price: number | null,
  cost: number | null,
) {
  return {
    commodity: { id, name, unit },
    quantity,
    price,
    cost,
    previousPrice: null,
    previousCost: null,
  } as unknown as BasketEstimate["lines"][number]
}

it.effect("shows a current total when only its comparison is incomplete and names both actual dates", () =>
  Effect.sync(() => {
    const html = render({ status: "complete", total: 37500 })
    assert.ok(html.includes("Rp 37.500"))
    assert.ok(html.includes("16 September 2026"))
    assert.ok(html.includes("15 September 2026"))
    assert.ok(html.includes("Belum dapat dibandingkan"))
    assert.ok(html.includes("Total untuk tanggal yang belum lengkap tidak ditampilkan"))
    assert.ok(!html.includes("Rp 0"))
  }),
)

it.effect("explains empty and invalid input without presenting them as zero-cost baskets", () =>
  Effect.sync(() => {
    assert.ok(render({ status: "empty" }).includes("Isi jumlah terlebih dahulu"))
    const invalid = render({ status: "invalid" })
    assert.ok(invalid.includes("Perbaiki jumlah yang ditandai"))
    assert.ok(!invalid.includes("Rp 0"))
  }),
)

it.effect("itemises only the chosen foods on the receipt with quantity, unit price and line cost", () =>
  Effect.sync(() => {
    const html = render({ status: "complete", total: 47125 }, { status: "incomplete" }, [
      line("beras", "Beras", "kg", { valid: true, hundredths: 200 }, 16950, 33900),
      line("cabai-merah", "Cabai Merah", "kg", { valid: true, hundredths: 25 }, 53100, 13275),
      line("gula-pasir", "Gula Pasir", "kg", { valid: true, hundredths: 0 }, 19950, null),
    ])
    assert.ok(html.includes("2 kg × Rp 16.950/kg"))
    assert.ok(html.includes("Rp 33.900"))
    assert.ok(html.includes("0,25 kg × Rp 53.100/kg"))
    assert.ok(html.includes("Rp 13.275"))
    assert.ok(html.includes("Rp 47.125"))
    assert.ok(!html.includes("Gula Pasir"))
  }),
)

it.effect("shows a chosen food without a price as unavailable instead of a zero-cost line", () =>
  Effect.sync(() => {
    const html = render({ status: "incomplete" }, { status: "incomplete" }, [
      line("telur-ayam", "Telur Ayam Ras", "kg", { valid: true, hundredths: 100 }, null, null),
    ])
    assert.ok(html.includes("1 kg × harga belum tersedia"))
    assert.ok(html.includes("Belum lengkap"))
    assert.ok(!html.includes("Rp 0"))
  }),
)
