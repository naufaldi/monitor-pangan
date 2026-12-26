import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { HistoryRow } from "./AdminDesk.tsx"

const base = {
  id: "r1",
  commodityId: "beras",
  outlet: "pasar" as const,
  price: 15000,
  placeCode: "3171",
  seenOn: "2026-12-12",
  alias: null,
  reviewedAt: "2026-12-12T05:00:00.000Z",
  hasPhoto: false,
}

it.effect("a rejection without recorded evidence says so instead of hiding the field or inventing one", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(HistoryRow, {
        row: { ...base, status: "rejected", evidence: null, reviewNote: "foto tidak jelas" },
        busyAction: null,
        takedownOpen: false,
        note: "",
        onNote: () => {},
        onOpen: () => {},
        onCancel: () => {},
        onDecide: () => {},
        onReject: () => {},
      }),
    )
    assert.include(html, "Bukti tidak dicatat")
    assert.notInclude(html, "Tanpa bukti")
    assert.include(html, "foto tidak jelas")
    assert.include(html, "Ditolak")
    assert.notInclude(html, "Tarik")
  }),
)

it.effect("an accepted report shows the evidence the moderator recorded and the takedown action", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(HistoryRow, {
        row: { ...base, status: "reviewed", evidence: "receipt", reviewNote: null },
        busyAction: null,
        takedownOpen: false,
        note: "",
        onNote: () => {},
        onOpen: () => {},
        onCancel: () => {},
        onDecide: () => {},
        onReject: () => {},
      }),
    )
    assert.include(html, "Bukti: Struk")
    assert.include(html, "Tarik")
  }),
)
