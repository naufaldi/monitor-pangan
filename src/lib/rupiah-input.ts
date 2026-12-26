import { parseRupiahInput } from "./format.ts"

export type RupiahEdit = { text: string; caret: number }

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

/** Caret index in `text` just after the `count`-th digit; 0 digits means the start. */
function caretAfterDigits(text: string, count: number): number {
  if (count <= 0) return 0
  let seen = 0
  for (let i = 0; i < text.length; i++) {
    if (/\d/.test(text[i]!)) seen++
    if (seen === count) return i + 1
  }
  return text.length
}

function digitCount(text: string): number {
  return text.replace(/\D/g, "").length
}

/** True when every dot in `text` is one this helper would have placed itself. */
function isAutoGrouped(text: string): boolean {
  return /^[\d.]*$/.test(text) && text === group(text.replaceAll(".", ""))
}

function regroup(digits: string, before: number): RupiahEdit {
  const leading = digits.length - digits.replace(/^0+(?=\d)/, "").length
  const text = group(digits.slice(leading))
  return { text, caret: caretAfterDigits(text, Math.max(0, before - leading)) }
}

/**
 * Regroup a price field as the reader types, in Indonesian thousands ("100.000"), keeping the caret
 * after the same digit. Only separators this helper placed are moved: a dot or other mark the reader
 * typed or pasted keeps the text as entered, so the existing format error still explains "12.50".
 * An edit that removes only a separator never removes a digit: the separator is put back and the caret
 * steps across it (before it for a backward delete, after it for a forward delete), so the next delete
 * reaches the digit.
 */
export function editRupiahInput(previous: string, next: string, caret: number | null, inputType?: string): RupiahEdit {
  const at = Math.min(caret ?? next.length, next.length)
  let suffix = 0
  const maxSuffix = Math.min(previous.length, next.length - at)
  while (suffix < maxSuffix && previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++
  let prefix = 0
  const maxPrefix = Math.min(previous.length - suffix, next.length - suffix)
  while (prefix < maxPrefix && previous[prefix] === next[prefix]) prefix++
  const removed = previous.slice(prefix, previous.length - suffix)
  const inserted = next.slice(prefix, next.length - suffix)

  if (!/^\d*$/.test(inserted)) {
    const value = parseRupiahInput(next)
    if (value == null) return { text: next, caret: at }
    const text = group(String(value))
    return { text, caret: caretAfterDigits(text, digitCount(next.slice(0, at))) }
  }

  if (!isAutoGrouped(previous)) {
    return /^\d*$/.test(next) ? regroup(next, digitCount(next.slice(0, at))) : { text: next, caret: at }
  }

  const head = previous.slice(0, prefix).replaceAll(".", "")
  const tail = previous.slice(previous.length - suffix).replaceAll(".", "")
  const edit = regroup(head + inserted + tail, head.length + inserted.length)
  if (removed === "." && inserted === "" && inputType === "deleteContentForward" && edit.text[edit.caret] === ".") {
    return { text: edit.text, caret: edit.caret + 1 }
  }
  return edit
}

/**
 * A plain Backspace or Delete keypress with a collapsed caret right beside a separator in grouped text:
 * the digit across the separator, which is what the reader aimed at. Returns null for anything else so
 * the browser's own edit runs.
 */
export function deleteDigitAcrossSeparator(
  text: string,
  caret: number,
  direction: "backward" | "forward",
): RupiahEdit | null {
  if (!isAutoGrouped(text) || !text.includes(".")) return null
  const digitsBefore = digitCount(text.slice(0, caret))
  if (direction === "backward" && text[caret - 1] === "." && digitsBefore > 0) {
    const digits = text.replaceAll(".", "")
    return regroup(digits.slice(0, digitsBefore - 1) + digits.slice(digitsBefore), digitsBefore - 1)
  }
  if (direction === "forward" && text[caret] === "." && digitsBefore < digitCount(text)) {
    const digits = text.replaceAll(".", "")
    return regroup(digits.slice(0, digitsBefore) + digits.slice(digitsBefore + 1), digitsBefore)
  }
  return null
}
