import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { tdClass, thClass } from "./table.ts"

it.effect("numeric headers and cells align right and values never wrap", () =>
  Effect.sync(() => {
    assert.isTrue(thClass("end").includes("text-right"))
    const cell = tdClass("end")
    assert.isTrue(cell.includes("tabular-nums"))
    assert.isTrue(cell.includes("whitespace-nowrap"))
    assert.isTrue(cell.includes("text-right"))
  }),
)
