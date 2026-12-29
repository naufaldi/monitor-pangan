import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { buttonClass, cn, focusRing, inputClass, selectClass } from "./primitives.tsx"

const has = (classes: string, token: string): boolean => classes.split(" ").includes(token)

it.effect("every button variant shows feedback without animating when disabled or with reduced motion enabled", () =>
  Effect.sync(() => {
    for (const variant of ["pill", "rect", "primary"] as const) {
      const classes = buttonClass(variant)
      assert.isTrue(
        classes.split(" ").some((token) => token.startsWith("not-disabled:hover:bg-")),
        variant,
      )
      assert.isTrue(has(classes, "motion-reduce:transition-none"), variant)
      assert.isTrue(has(classes, "motion-reduce:active:scale-100"), variant)
      assert.isTrue(has(classes, "focus-visible:outline-2"), variant)
      assert.isTrue(has(classes, "focus-visible:outline-solid"), variant)
      assert.isTrue(has(classes, "focus-visible:outline-ring"), variant)
      assert.isTrue(has(classes, "disabled:opacity-50"), variant)
      assert.isTrue(has(classes, "disabled:active:scale-100"), variant)
    }
  }),
)

it.effect("inputs and selects share a minimum 44px height and visible focus ring", () =>
  Effect.sync(() => {
    for (const classes of [inputClass(), selectClass()]) {
      assert.isTrue(has(classes, "min-h-11"))
      assert.isTrue(has(classes, "focus-visible:outline-solid"))
      assert.isTrue(has(classes, "focus-visible:outline-ring"))
    }
  }),
)

it.effect("row focus keeps the solid ring when its offset moves inside the row", () =>
  Effect.sync(() => {
    const classes = cn(focusRing, "focus-visible:outline-offset-[-2px]")
    assert.isTrue(has(classes, "outline-none"))
    assert.isTrue(has(classes, "focus-visible:outline-solid"))
    assert.isTrue(has(classes, "focus-visible:outline-2"))
    assert.isTrue(has(classes, "focus-visible:outline-ring"))
    assert.isTrue(has(classes, "focus-visible:outline-offset-[-2px]"))
    assert.isFalse(has(classes, "focus-visible:outline-offset-2"))
  }),
)
