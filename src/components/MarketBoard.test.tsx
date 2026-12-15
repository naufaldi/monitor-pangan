import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { renderToStaticMarkup } from "react-dom/server"
import { provider } from "#/data/provider.ts"
import { MarketBoard } from "./MarketBoard.tsx"

it.effect("shows national prices and survey movements, never an unchanged price for an absent comparison", () =>
  Effect.sync(() => {
    const date = "2026-09-16"
    const previousDate = "2026-09-15"
    const html = renderToStaticMarkup(
      <MarketBoard
        date={date}
        previousDate={previousDate}
        commodityId="beras"
        current={provider.snapshot(date, "beras")}
        previous={{ status: "error", date: previousDate }}
        onSelect={() => {}}
      />,
    )
    const buttons = html.match(/<button\b.*?<\/button>/gs) ?? []
    assert.lengthOf(buttons, 6)
    const rice = buttons.find((button) => button.includes("Beras")) ?? ""
    assert.include(rice, 'aria-pressed="true"')
    assert.include(rice, "Tanpa pembanding")
    assert.notInclude(rice, "Tetap")
    const chili = buttons.find((button) => button.includes("Cabai Merah")) ?? ""
    assert.include(chili, "63.300")
    assert.include(chili, "-Rp 850")
    assert.include(html, "Cakupan provinsi bisa berbeda")
  }),
)
