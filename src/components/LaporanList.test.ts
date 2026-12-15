import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { PublicReport } from "../data/laporan.ts"
import { LaporanList } from "./LaporanList.tsx"

const report = (overrides: Partial<PublicReport>): PublicReport => ({
  id: "00000000-0000-4000-8000-000000000001",
  commodityId: "beras",
  outlet: "pasar",
  price: 15800,
  placeCode: "3273",
  seenOn: "2026-12-14",
  alias: null,
  evidence: "receipt",
  hasPhoto: false,
  ...overrides,
})

const render = (rows: readonly PublicReport[], canLoadOlder = false) =>
  renderToStaticMarkup(createElement(LaporanList, { rows, canLoadOlder, onLoadOlder: () => {} }))
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

it.effect("a reviewed report reads as a community price with its place, source and review caveat", () =>
  Effect.sync(() => {
    const html = render([report({})])
    const shown = text(html)
    assert.ok(shown.includes("Beras"))
    assert.ok(shown.includes("15.800"))
    assert.ok(shown.includes("/kg"))
    assert.ok(shown.includes("Pasar · Kota Bandung · Jawa Barat"))
    assert.ok(shown.includes("14 Des 2026 · Anonim · Struk · Foto tidak tersedia."))
    assert.ok(shown.includes("Ditinjau"))
    assert.ok(shown.includes("bukan data PIHPS"))
    assert.ok(html.includes('aria-describedby="ditinjau-arti"'))
    assert.ok(html.includes('id="ditinjau-arti"'))
    // The food illustration is decorative; the photo itself is never requested for a photo-less report.
    assert.ok(html.includes('aria-hidden="true"'))
    assert.ok(!html.includes("/foto/"))
  }),
)

it.effect("a report with a photo shows that photo, and older pages load only on request", () =>
  Effect.sync(() => {
    const withPhoto = render([report({ hasPhoto: true, alias: "Contoh A", evidence: "board" })], true)
    const shown = text(withPhoto)
    assert.ok(withPhoto.includes('src="/foto/00000000-0000-4000-8000-000000000001"'))
    assert.ok(shown.includes("Contoh A · Papan harga"))
    assert.ok(!shown.includes("Foto tidak tersedia."))
    assert.ok(shown.includes("Muat laporan lebih lama"))
    assert.ok(!text(render([report({})], false)).includes("Muat laporan lebih lama"))
  }),
)
