/** Last settled selection, and whether arriving at it should play the direction cue. */
export type SettleState = { key: string | null; animate: boolean }

export const INITIAL_SETTLE: SettleState = { key: null, animate: false }

/**
 * Advance only when a new selection has resolved. Mount, loading, errors and
 * refreshes of the same selection never animate: any unsettled moment spends the cue.
 */
export function nextSettle(previous: SettleState, key: string | null): SettleState {
  if (key == null) return previous.animate ? { key: previous.key, animate: false } : previous
  if (key === previous.key) return previous
  return { key, animate: previous.key != null }
}
