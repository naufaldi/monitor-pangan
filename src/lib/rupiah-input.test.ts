import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { parseRupiahInput } from "./format.ts"
import { deleteDigitAcrossSeparator, editRupiahInput } from "./rupiah-input.ts"

/** Type keys one by one at the end, as a person would. */
function typeKeys(keys: string): { text: string; caret: number } {
  let state = { text: "", caret: 0 }
  for (const key of keys) {
    const next = state.text.slice(0, state.caret) + key + state.text.slice(state.caret)
    state = editRupiahInput(state.text, next, state.caret + 1, "insertText")
  }
  return state
}

it.effect("groups rupiah while typing and the value stays the same number", () =>
  Effect.sync(() => {
    assert.deepStrictEqual(typeKeys("10000"), { text: "10.000", caret: 6 })
    assert.deepStrictEqual(typeKeys("100000"), { text: "100.000", caret: 7 })
    assert.deepStrictEqual(typeKeys("1000000"), { text: "1.000.000", caret: 9 })
    assert.strictEqual(parseRupiahInput(typeKeys("100000").text), 100000)
    assert.deepStrictEqual(typeKeys("999"), { text: "999", caret: 3 })
  }),
)

it.effect("keeps the caret after the same digit when editing in the middle", () =>
  Effect.sync(() => {
    // "10.|000" type 5 → "105.000" with caret after 5
    assert.deepStrictEqual(editRupiahInput("10.000", "10.5000", 4, "insertText"), { text: "105.000", caret: 3 })
    // "1|0.000" delete the 0 after the caret
    assert.deepStrictEqual(editRupiahInput("10.000", "1.000", 1, "deleteContentForward"), { text: "1.000", caret: 1 })
    // "100.0|00" backspace → "10.000", caret stays after the fourth remaining digit
    assert.deepStrictEqual(editRupiahInput("100.000", "100.00", 5, "deleteContentBackward"), {
      text: "10.000",
      caret: 5,
    })
  }),
)

it.effect("a key press beside a separator deletes the digit across it", () =>
  Effect.sync(() => {
    // Backspace at "100.|000" removes the 0 before the dot.
    assert.deepStrictEqual(deleteDigitAcrossSeparator("100.000", 4, "backward"), { text: "10.000", caret: 2 })
    // Delete at "100|.000" removes the 0 after the dot.
    assert.deepStrictEqual(deleteDigitAcrossSeparator("100.000", 3, "forward"), { text: "10.000", caret: 4 })
    // Not beside a separator, or text the reader punctuated: leave it to the browser.
    assert.isNull(deleteDigitAcrossSeparator("100.000", 5, "backward"))
    assert.isNull(deleteDigitAcrossSeparator("100.000", 4, "forward"))
    assert.isNull(deleteDigitAcrossSeparator("12.50", 3, "backward"))
  }),
)

it.effect("clears to empty and pastes plain or grouped rupiah, leaving other text for the format error", () =>
  Effect.sync(() => {
    assert.deepStrictEqual(editRupiahInput("10.000", "", 0, "deleteContentBackward"), { text: "", caret: 0 })
    assert.deepStrictEqual(editRupiahInput("", "100000", 6, "insertFromPaste"), { text: "100.000", caret: 7 })
    assert.deepStrictEqual(editRupiahInput("", "Rp 12.500", 9, "insertFromPaste"), { text: "12.500", caret: 6 })
    assert.deepStrictEqual(editRupiahInput("", "12,5", 4, "insertFromPaste"), { text: "12,5", caret: 4 })
    assert.deepStrictEqual(editRupiahInput("", "1.00", 4, "insertFromPaste"), { text: "1.00", caret: 4 })
    assert.deepStrictEqual(editRupiahInput("12", "12,", 3, "insertText"), { text: "12,", caret: 3 })
    assert.isNull(parseRupiahInput("12,"))
    assert.deepStrictEqual(editRupiahInput("", "007", 3, "insertText"), { text: "7", caret: 1 })
  }),
)

it.effect("a dot the reader typed is theirs: 12.50 stays malformed instead of becoming 1.250", () =>
  Effect.sync(() => {
    const typed = typeKeys("12.50")
    assert.deepStrictEqual(typed, { text: "12.50", caret: 5 })
    assert.isNull(parseRupiahInput(typed.text))
    assert.deepStrictEqual(typeKeys("12.500"), { text: "12.500", caret: 6 })
    assert.strictEqual(parseRupiahInput(typeKeys("12.500").text), 12500)
    assert.deepStrictEqual(editRupiahInput("12.50", "1250", 2, "deleteContentBackward"), { text: "1.250", caret: 3 })
  }),
)

it.effect("pasting digits inside a grouped value regroups around them", () =>
  Effect.sync(() => {
    // "10.00|0" paste "5" → "100.050", caret after the 5
    assert.deepStrictEqual(editRupiahInput("10.000", "10.0050", 6, "insertFromPaste"), { text: "100.050", caret: 6 })
    assert.deepStrictEqual(editRupiahInput("10.000", "10.25000", 5, "insertFromPaste"), { text: "1.025.000", caret: 5 })
    // Pasting punctuation into the middle is the reader's text and stays malformed.
    assert.deepStrictEqual(editRupiahInput("10.000", "10.0,50", 6, "insertFromPaste"), { text: "10.0,50", caret: 6 })
  }),
)

it.effect("an edit that removes only a separator keeps every digit and steps the caret across it", () =>
  Effect.sync(() => {
    // A selected dot or a collapsed caret, whichever: the dot comes back and no digit is lost.
    assert.deepStrictEqual(editRupiahInput("10.000", "10000", 2, "deleteContentBackward"), { text: "10.000", caret: 2 })
    assert.deepStrictEqual(editRupiahInput("10.000", "10000", 2, "deleteContentForward"), { text: "10.000", caret: 3 })
    assert.strictEqual(parseRupiahInput(editRupiahInput("10.000", "10000", 2, "deleteContentBackward").text), 10000)
    // The caret now sits before the dot (backward) or after it (forward), so the next delete reaches a digit.
    assert.deepStrictEqual(editRupiahInput("10.000", "1.000", 1, "deleteContentBackward"), { text: "1.000", caret: 1 })
    assert.deepStrictEqual(editRupiahInput("10.000", "10.00", 3, "deleteContentForward"), { text: "1.000", caret: 3 })
  }),
)
