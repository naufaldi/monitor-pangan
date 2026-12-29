import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { listboxOptionClass } from "./listbox.tsx"

it.effect("selected option uses the neutral selected tint", () =>
  Effect.sync(() => {
    const selected = listboxOptionClass(true)
    assert.isTrue(selected.includes("bg-selected"))
  }),
)
