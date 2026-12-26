import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { renderToStaticMarkup } from "react-dom/server"
import type { AffordabilityRow } from "#/lib/daya-beli.ts"
import { DayaBeliSummary } from "./DayaBeliSummary.tsx"

const row = (over: Partial<AffordabilityRow>): AffordabilityRow => ({
  regionCode: "31",
  name: "Jakarta Raya",
  wageRpPerBulan: 5729876,
  price: 16950,
  amount: 338,
  unit: "kg",
  rank: 1,
  ...over,
})

const base = {
  commodityId: "beras",
  commodityName: "Beras",
  unit: "kg" as const,
  priceDate: "2026-09-16",
  wageYear: 2026,
  ranked: 31,
  total: 38,
  stalePriceYear: null,
}

it.effect(
  "shows the strongest and weakest province on one market board with the wage and price behind the amount",
  () =>
    Effect.sync(() => {
      const html = renderToStaticMarkup(
        <DayaBeliSummary
          {...base}
          highest={row({})}
          lowest={row({
            regionCode: "32",
            name: "Jawa Barat",
            wageRpPerBulan: 2191232,
            price: 14800,
            amount: 148,
            rank: 30,
          })}
        />,
      )
      assert.include(html, "border-ink")
      assert.include(html, "<img")
      assert.include(html, "Daya beli tertinggi · pekerja formal · 16 Sep 2026")
      assert.match(html, />338<.*>kg</s)
      assert.include(html, "Jakarta Raya")
      assert.include(html, "#1")
      assert.include(html, "Rp 5.729.876/bulan")
      assert.include(html, "Rp 16.950/kg")
      assert.include(html, "Jawa Barat")
      assert.include(html, "148 kg")
      assert.include(html, "31 dari 38")
      assert.include(html, "UMP 2026")
      assert.include(html, "bukan pengukuran upah harian")
      assert.notInclude(html, "antar-tahun")
    }),
)

it.effect("keeps the cross-year warning and the no-data state instead of inventing an amount", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      <DayaBeliSummary
        {...base}
        commodityId="tidak-ada"
        stalePriceYear={2025}
        ranked={0}
        highest={null}
        lowest={null}
      />,
    )
    assert.include(html, "UMP 2026 dipadukan dengan harga 2025")
    assert.include(html, "Data tidak tersedia")
    assert.notInclude(html, "<img")
    assert.notInclude(html, "Daya beli tertinggi")
  }),
)
