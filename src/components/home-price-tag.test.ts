import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { ProvincePanel } from "./ProvincePanel.tsx"

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const base = {
  commodityId: "bawang-merah",
  commodityName: "Bawang Merah",
  average: 36850,
  min: 33000,
  max: 41000,
  unit: "kg" as const,
  date: "2026-09-16",
}

it.effect("national price tag shows the change since the previous survey next to the current price", () =>
  Effect.sync(() => {
    const text = visibleText(
      renderToStaticMarkup(
        createElement(ProvincePanel, {
          ...base,
          provinceName: null,
          price: null,
          change: {
            kind: "pair",
            prevDate: "2026-09-15",
            rp: -400,
            pct: -1.0738,
            direction: "down",
            coverage: { now: 31, prev: 30 },
          },
        }),
      ),
    )
    assert.include(text, "Bawang Merah · Nasional")
    assert.include(text, "Rp 36.850 /kg")
    assert.include(text, "Turun Rp 400/kg (-1,1%)")
    assert.include(text, "Sejak survei 15 Sep 2026")
    assert.include(text, "Rata-rata 31 provinsi · survei sebelumnya 30 provinsi")
  }),
)

it.effect("province tag keeps time change and national comparison apart", () =>
  Effect.sync(() => {
    const text = visibleText(
      renderToStaticMarkup(
        createElement(ProvincePanel, {
          ...base,
          commodityId: "beras",
          commodityName: "Beras",
          provinceName: "Kalimantan Tengah",
          price: 19950,
          average: 16350,
          change: {
            kind: "pair",
            prevDate: "2026-09-15",
            rp: 0,
            pct: 0,
            direction: "flat",
            coverage: { now: 31, prev: 31 },
          },
        }),
      ),
    )
    assert.include(text, "Relatif stabil (0,0%)")
    assert.include(text, "Sejak survei 15 Sep 2026")
    assert.include(text, "Rp 3.600/kg di atas rata-rata nasional")
    assert.notInclude(text, "Rata-rata 31 provinsi")
  }),
)

it.effect("without a pair the tag says so and never invents a zero change", () =>
  Effect.sync(() => {
    const text = visibleText(
      renderToStaticMarkup(
        createElement(ProvincePanel, {
          ...base,
          provinceName: null,
          price: null,
          change: { kind: "none", reason: "earliest", prevDate: null },
        }),
      ),
    )
    assert.include(text, "Rp 36.850 /kg")
    assert.include(text, "Belum ada pembanding · ini survei pertama yang tersedia")
    assert.notInclude(text, "0,0%")
    assert.notInclude(text, "Rp 0")
    const pending = visibleText(
      renderToStaticMarkup(
        createElement(ProvincePanel, {
          ...base,
          provinceName: null,
          price: null,
          change: { kind: "pending", prevDate: "2026-09-15" },
        }),
      ),
    )
    assert.include(pending, "Memuat survei 15 Sep 2026…")
  }),
)
