import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { renderToStaticMarkup } from "react-dom/server"
import { SP2KP_COMMODITIES } from "#/data/sp2kp-catalog.ts"
import { NationalHntPrice, type Sp2kpSeries } from "./NationalHntPrice.tsx"

const terigu = SP2KP_COMMODITIES[0]!
const series = (overrides: Partial<Sp2kpSeries> = {}): Sp2kpSeries => ({
  commodityId: "tepung-terigu",
  name: "Tepung Terigu",
  unit: "kg",
  latest: { date: "2026-12-15", price: 12727 },
  previous: { date: "2026-12-14", price: 12724 },
  ...overrides,
})
type Props = Parameters<typeof NationalHntPrice>[0]
const text = (props: Partial<Props>) =>
  renderToStaticMarkup(
    <NationalHntPrice
      commodity={terigu}
      status="ready"
      today="2026-12-15"
      provinceFallback="Beras"
      onRetry={() => {}}
      {...props}
    />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
const ATTRIBUTION_2026 =
  "Sumber: Portal Satu Data Kementerian Perdagangan (satudata.kemendag.go.id) – 2026, diolah kembali oleh Monitor Pangan."

it.effect(
  "shows the national HNT price with its own survey date, the change since the previous HNT survey and the source below it",
  () =>
    Effect.sync(() => {
      const rendered = text({ series: series() })
      assert.include(rendered, "Tepung Terigu · Nasional (HNT)")
      assert.include(rendered, "Rp 12.727 /kg")
      assert.include(rendered, "+Rp 3 sejak 14 Des 2026")
      assert.include(rendered, "Survei SP2KP 15 Desember 2026")
      assert.notInclude(rendered, "bukan harga hari ini")
      assert.include(rendered, "HNT (Harga Nasional Tertimbang) SP2KP Kemendag adalah rata-rata tertimbang nasional")
      assert.include(rendered, "bukan harga di setiap provinsi dan bukan angka PIHPS")
      assert.include(rendered, ATTRIBUTION_2026)
      assert.include(rendered, "Memilih provinsi beralih ke harga PIHPS beras")
      assert.notInclude(rendered, "eceran")
      assert.notInclude(rendered, "Data contoh")
    }),
)

it.effect("an older survey says it is not today's price, and a fall reads as a fall", () =>
  Effect.sync(() => {
    const rendered = text({
      series: series({ latest: { date: "2026-12-11", price: 12707 }, previous: { date: "2026-12-10", price: 12710 } }),
      today: "2026-12-15",
    })
    assert.include(rendered, "Survei SP2KP 11 Desember 2026 · bukan harga hari ini")
    assert.include(rendered, "-Rp 3 sejak 10 Des 2026")
  }),
)

it.effect("until the Jakarta clock resolves it never claims the survey is old", () =>
  Effect.sync(() => {
    assert.notInclude(
      text({ series: series({ latest: { date: "2026-12-11", price: 12707 } }), today: null }),
      "bukan harga hari ini",
    )
  }),
)

it.effect("compares only two observations under the February 2026 HNT method, and never invents a baseline", () =>
  Effect.sync(() => {
    const noPrevious = text({ series: series({ previous: null }) })
    assert.include(noPrevious, "Tanpa pembanding")
    assert.notInclude(noPrevious, "sejak")
    const oldMethod = text({
      series: series({ latest: { date: "2026-02-02", price: 12000 }, previous: { date: "2026-01-30", price: 11000 } }),
    })
    assert.include(oldMethod, "Tanpa pembanding")
    assert.notInclude(oldMethod, "+Rp 1.000")
  }),
)

it.effect("a staple without an HNT observation stays empty, never zero, and still names its source", () =>
  Effect.sync(() => {
    const rendered = text({ series: series({ latest: null, previous: null }), today: "2027-01-04" })
    assert.include(rendered, "Belum ada observasi HNT")
    assert.notInclude(rendered, "Rp 0")
    assert.notInclude(rendered, "/kg")
    assert.include(rendered, "(satudata.kemendag.go.id) – 2027, diolah kembali oleh Monitor Pangan.")
  }),
)

it.effect("the attribution year is the survey year of the shown series", () =>
  Effect.sync(() => {
    assert.include(
      text({ series: series({ latest: { date: "2026-12-31", price: 12800 }, previous: null }), today: "2027-01-02" }),
      ATTRIBUTION_2026,
    )
  }),
)

it.effect("loading and failed requests say so, and a failure offers a retry", () =>
  Effect.sync(() => {
    const loading = text({ status: "loading" })
    assert.include(loading, "Memuat harga HNT…")
    assert.notInclude(loading, "/kg")
    let retried = 0
    const html = renderToStaticMarkup(
      <NationalHntPrice
        commodity={terigu}
        status="error"
        today="2026-12-15"
        provinceFallback="Beras"
        onRetry={() => {
          retried += 1
        }}
      />,
    )
    assert.include(html, "Harga HNT gagal dimuat")
    assert.include(html, "Coba lagi")
    assert.strictEqual(retried, 0)
  }),
)
