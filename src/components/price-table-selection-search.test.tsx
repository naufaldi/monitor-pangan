import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { vi } from "vitest"
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { SearchInput } from "@monitor-pangan/ui"
import { PriceTable } from "./PriceTable.tsx"
import { SelectedProvinceSummary } from "./SelectedProvinceSummary.tsx"

// No DOM renderer is installed. Run the real component with retained hook slots and drive its search handler.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }))
vi.mock("react", (original) =>
  original<typeof import("react")>().then((react) => ({
    ...react,
    useEffect: () => {},
    useMemo: (factory: () => unknown) => factory(),
    useState: (initial: unknown) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = initial
      return [
        hooks.slots[index],
        (value: unknown) => {
          hooks.slots[index] =
            typeof value === "function" ? (value as (v: unknown) => unknown)(hooks.slots[index]) : value
        },
      ]
    },
    useRef: (initial: unknown) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial }
      return hooks.slots[index]
    },
  })),
)

// biome-ignore lint/suspicious/noExplicitAny: test helper reads arbitrary props from rendered React elements.
type Element = ReactElement<Record<string, any>>
function find(node: ReactNode, type: unknown): Element {
  const visit = (value: ReactNode): Element | undefined => {
    if (Array.isArray(value)) return value.map(visit).find(Boolean)
    if (!isValidElement<Element["props"]>(value)) return undefined
    if (value.type === type) return value
    for (const child of Object.values(value.props)) {
      const found = isValidElement(child) || Array.isArray(child) ? visit(child as ReactNode) : undefined
      if (found) return found
    }
    return undefined
  }
  const result = visit(node)
  assert.ok(result, `missing component ${String(type)}`)
  return result
}

const rows = [
  { regionCode: "11", name: "Aceh", price: 15700 },
  { regionCode: "62", name: "Kalimantan Tengah", price: 19950 },
  { regionCode: "63", name: "Kalimantan Selatan", price: 19550 },
]
const props = {
  commodityName: "Beras",
  date: "2026-09-16",
  rows,
  unit: "kg" as const,
  average: 16350,
  selectedCode: "62",
  onSelect: () => {},
  selectedDetail: createElement(SelectedProvinceSummary, {
    provinceName: "Kalimantan Tengah",
    price: 19950,
    average: 16350,
    unit: "kg",
    date: "2026-09-16",
    action: createElement("a", { href: "/tren?komoditas=beras&provinsi=62" }, "Lihat tren Kalimantan Tengah"),
  }),
}
const render = () => {
  hooks.cursor = 0
  return PriceTable(props)
}
const links = (tree: ReactNode) =>
  renderToStaticMarkup(tree as ReactElement).match(
    /<a href="\/tren\?komoditas=beras&amp;provinsi=62">Lihat tren Kalimantan Tengah<\/a>/g,
  )?.length ?? 0

it.effect(
  "keeps exactly one trend link for the selected province before, during and after a search hides its row",
  () =>
    Effect.sync(() => {
      hooks.slots = []
      let tree = render()
      assert.strictEqual(links(tree), 1, "before search")
      find(tree, SearchInput).props.onValueChange("Aceh")
      tree = render()
      const html = renderToStaticMarkup(tree as ReactElement)
      assert.include(html, "1 dari 3 provinsi ditampilkan")
      assert.notInclude(html, 'aria-selected="true"')
      assert.strictEqual(links(tree), 1, "row filtered out")
      find(tree, SearchInput).props.onValueChange("zzz")
      tree = render()
      assert.include(renderToStaticMarkup(tree as ReactElement), "Tidak ada provinsi yang cocok")
      assert.strictEqual(links(tree), 1, "no matches")
      find(tree, SearchInput).props.onValueChange("")
      tree = render()
      assert.strictEqual(links(tree), 1, "search cleared")
      assert.match(
        renderToStaticMarkup(tree as ReactElement),
        /aria-selected="true"[^>]*>[\s\S]*?Kalimantan Tengah[\s\S]*?<tr[^>]*>[\s\S]*?Lihat tren Kalimantan Tengah/,
      )
    }),
)
