import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { renderToStaticMarkup } from "react-dom/server"
import type { Sp2kpNational } from "#/data/sp2kp-schema.ts"
import { NationalHntSection } from "./NationalHntPanel.tsx"

const national = (overrides: Partial<Sp2kpNational> = {}): Sp2kpNational => ({
  source: "sp2kp-hnt",
  series: [
    { commodityId: "tepung-terigu", name: "Tepung Terigu", unit: "kg", latest: { date: "2026-12-15", price: 12727 }, previous: { date: "2026-12-14", price: 12724 } },
    { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: { date: "2026-12-15", price: 14100 }, previous: { date: "2026-12-14", price: 14082 } },
    { commodityId: "ikan-kembung", name: "Ikan Kembung", unit: "kg", latest: { date: "2026-12-15", price: 44973 }, previous: { date: "2026-12-14", price: 44985 } },
    { commodityId: "tahu-putih", name: "Tahu Putih", unit: "kg", latest: { date: "2026-12-15", price: 12123 }, previous: { date: "2026-12-14", price: 12114 } },
    { commodityId: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", latest: { date: "2026-12-15", price: 14809 }, previous: { date: "2026-12-14", price: 14801 } },
  ],
  ...overrides,
})
const markup = (props: Parameters<typeof NationalHntSection>[0]) => renderToStaticMarkup(<NationalHntSection {...props} />)
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

it.effect("shows every national price with their own survey dates, the change since the previous survey and the source", () =>
  Effect.sync(() => {
    const html = markup({ status: "ready", national: national(), today: "2026-12-15", onRetry: () => {} })
    assert.include(html, 'aria-label="Harga nasional HNT"')
    const rendered = text(html)
    assert.include(rendered, "Tepung Terigu")
    assert.include(rendered, "Kedelai Impor")
    assert.include(rendered, "12.727 /kg")
    assert.include(rendered, "14.100 /kg")
    assert.include(rendered, "Survei 15 Desember 2026")
    assert.include(rendered, "+Rp 3 dari 14 Des 2026")
    assert.include(rendered, "+Rp 18 dari 14 Des 2026")
    assert.include(rendered, "Ikan Kembung")
    assert.include(rendered, "44.973 /kg")
    assert.include(rendered, "-Rp 12 dari 14 Des 2026")
    assert.include(rendered, "Tahu Putih")
    assert.include(rendered, "12.123 /kg")
    assert.include(rendered, "Tempe Bungkus")
    assert.include(rendered, "14.809 /kg")
    assert.include(rendered, "Terigu, kedelai impor, ikan kembung, tahu dan tempe")
    assert.include(rendered, "Sumber: Portal Satu Data Kementerian Perdagangan (satudata.kemendag.go.id) – 2026, diolah kembali oleh Monitor Pangan.")
    assert.include(rendered, "SP2KP Kemendag")
    assert.include(rendered, "bukan harga yang berlaku di setiap daerah")
    assert.notInclude(rendered, "bukan harga hari ini")
    assert.notInclude(rendered, "eceran")
    assert.notInclude(rendered, "Data contoh")
  }),
)

it.effect("qualifies an older survey as not today's price and shows a falling change in its own direction", () =>
  Effect.sync(() => {
    const rendered = text(markup({
      status: "ready",
      national: national({
        series: [
          { commodityId: "tepung-terigu", name: "Tepung Terigu", unit: "kg", latest: { date: "2026-12-11", price: 12707 }, previous: { date: "2026-12-10", price: 12710 } },
          { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: { date: "2026-12-11", price: 14082 }, previous: null },
        ],
      }),
      today: "2026-12-15",
      onRetry: () => {},
    }))
    assert.include(rendered, "Survei 11 Desember 2026 · bukan harga hari ini")
    assert.include(rendered, "-Rp 3 dari 10 Des 2026")
    assert.include(rendered, "Tanpa pembanding")
  }),
)

it.effect("shows a variant without an observation as empty text, never as a zero price", () =>
  Effect.sync(() => {
    const rendered = text(markup({
      status: "ready",
      national: national({
        series: [
          { commodityId: "tepung-terigu", name: "Tepung Terigu", unit: "kg", latest: null, previous: null },
          { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: null, previous: null },
        ],
      }),
      today: "2026-12-15",
      onRetry: () => {},
    }))
    assert.include(rendered, "Tepung Terigu")
    assert.include(rendered, "Kedelai Impor")
    assert.include(rendered, "Belum ada observasi HNT.")
    assert.notInclude(rendered, "Rp 0")
    assert.notInclude(rendered, "Survei")
    assert.notInclude(rendered, "Tanpa pembanding")
  }),
)

it.effect("shows a loading state and an error state with a retry action", () =>
  Effect.sync(() => {
    const loading = markup({ status: "loading", today: "2026-12-15", onRetry: () => {} })
    assert.include(text(loading), "Memuat harga HNT…")
    assert.include(loading, 'aria-busy="true"')
    const failed = markup({ status: "error", today: "2026-12-15", onRetry: () => {} })
    assert.include(failed, 'role="alert"')
    assert.include(text(failed), "Harga HNT gagal dimuat")
    assert.include(text(failed), "Coba lagi")
    assert.notInclude(text(failed), "12.727")
  }),
)

it.effect("dates the Satu Data attribution by the newest survey shown, or today while nothing is shown", () =>
  Effect.sync(() => {
    const across = text(markup({
      status: "ready",
      national: national({
        series: [
          { commodityId: "tepung-terigu", name: "Tepung Terigu", unit: "kg", latest: { date: "2026-12-31", price: 12727 }, previous: null },
          { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: { date: "2027-01-04", price: 14100 }, previous: null },
          { commodityId: "ikan-kembung", name: "Ikan Kembung", unit: "kg", latest: null, previous: null },
          { commodityId: "tahu-putih", name: "Tahu Putih", unit: "kg", latest: null, previous: null },
          { commodityId: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", latest: null, previous: null },
        ],
      }),
      today: "2027-01-05",
      onRetry: () => {},
    }))
    assert.include(across, "(satudata.kemendag.go.id) – 2027, diolah kembali oleh Monitor Pangan.")
    const failed = text(markup({ status: "error", today: "2026-12-16", onRetry: () => {} }))
    assert.include(failed, "(satudata.kemendag.go.id) – 2026, diolah kembali oleh Monitor Pangan.")
  }),
)
