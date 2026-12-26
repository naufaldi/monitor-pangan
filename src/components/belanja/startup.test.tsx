import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { healthStatusCopy } from "#/components/PriceFreshness.tsx"
import { Route } from "#/routes/belanja-100rb.tsx"

const render = (component: unknown) => renderToStaticMarkup(createElement(component as ComponentType))

it.effect("before the page script runs, the shell shows a receipt loading state without any price or total", () =>
  Effect.sync(() => {
    const html = render(Route.options.pendingComponent)
    assert.ok(html.includes("Rp 100 Ribu"))
    assert.ok(html.includes("Daftar belanja"))
    assert.ok(html.includes("Memuat daftar belanja…"))
    assert.ok(html.includes('aria-busy="true"'))
    for (const item of ["Beras", "Telur Ayam Ras", "Minyak Goreng", "Bawang Merah", "Cabai Merah"]) {
      assert.include(html, item)
    }
    assert.notInclude(html, "Harga belum tersedia")
    assert.ok(!html.includes("Total belanja"))
    assert.ok(!html.includes("Sisa uang"))
    assert.deepStrictEqual(
      html.match(/Rp[\s\u00a0]?[\d.]+/g)?.map((amount) => amount.replace(/\D/g, "")),
      ["100", "100000"],
    )
  }),
)

it.effect("the receipt renders from available survey prices while the PIHPS status check has not finished", () =>
  Effect.sync(() => {
    const html = render(Route.options.component)
    assert.ok(html.includes("Total belanja"))
    assert.ok(html.includes("PIHPS eceran"))
    assert.ok(!html.includes("Memuat daftar belanja…"))
  }),
)

it.effect("before any status check starts, the status card does not claim one is running", () =>
  Effect.sync(() => {
    const idle = healthStatusCopy({ status: "idle", refreshFailed: false, healthFailed: false, health: null })
    assert.ok(!idle.includes("Memeriksa"))
    assert.ok(idle.includes("latar"))
    const loading = healthStatusCopy({ status: "loading", refreshFailed: false, healthFailed: false, health: null })
    assert.ok(loading.includes("Memeriksa"))
    assert.ok(loading.includes("latar"))
  }),
)
