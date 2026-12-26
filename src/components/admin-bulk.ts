import { Effect } from "effect"
import { LaporanClientError } from "#/data/laporan-client.ts"
import type { DecideBody, Evidence } from "#/data/laporan.ts"

export const REJECT_NOTE_MAX = 500

export type BulkAction = { readonly kind: "approve" } | { readonly kind: "reject"; readonly note: string }

/** One selected pending report and the evidence the moderator chose for it. Never defaulted to a stronger claim. */
export type BulkTarget = { readonly id: string; readonly evidence: Evidence }

/**
 * approved/rejected: this request changed the report. unchanged: it already had that outcome.
 * conflict: it changed to something else, so nothing was applied. uncertain: no reliable answer, safe to retry
 * because the server treats a repeated decision as a no-op. skipped: not sent because the session ended.
 */
export type BulkOutcome =
  "approved" | "rejected" | "unchanged" | "conflict" | "missing" | "uncertain" | "refused" | "skipped"

export type BulkResult = { readonly id: string; readonly outcome: BulkOutcome }
export type BulkRun = { readonly results: readonly BulkResult[]; readonly sessionExpired: boolean }
export type BulkPost = (body: DecideBody) => Effect.Effect<{ readonly changed: boolean }, LaporanClientError>

export type BulkState =
  | { readonly phase: "idle" }
  | { readonly phase: "reason" }
  | { readonly phase: "confirm"; readonly action: BulkAction; readonly targets: readonly BulkTarget[] }
  | { readonly phase: "running"; readonly action: BulkAction; readonly targets: readonly BulkTarget[] }
  | {
      readonly phase: "done"
      readonly action: BulkAction
      readonly targets: readonly BulkTarget[]
      readonly run: BulkRun
    }

export type BulkLock = {
  /** No new decision, selection, filter change or status refresh may start. */
  readonly locked: boolean
  /** A batch is running or its result is on screen: when the session ends, the result must outlive the desk. */
  readonly holdsResult: boolean
}

export function bulkLock(state: BulkState): BulkLock {
  switch (state.phase) {
    case "idle":
    case "reason":
      return { locked: false, holdsResult: false }
    case "confirm":
      return { locked: true, holdsResult: false }
    case "running":
      return { locked: true, holdsResult: true }
    case "done":
      return { locked: false, holdsResult: true }
    default: {
      const _exhaustive: never = state
      return _exhaustive
    }
  }
}

export type BulkSnapshot = {
  readonly bulk: BulkState
  readonly labels: Readonly<Record<string, string>>
  readonly stopped: boolean
}

/**
 * One batch owner per signed-in session, created by the admin route. The desk drives it; the route reads it to
 * decide whether a 401 shows the session-ended result view, and stops it so no further decision is sent.
 */
export function createBulkRunner(post: BulkPost) {
  let snapshot: BulkSnapshot = { bulk: { phase: "idle" }, labels: {}, stopped: false }
  const listeners = new Set<() => void>()
  const update = (next: Partial<BulkSnapshot>) => {
    snapshot = { ...snapshot, ...next }
    for (const listener of listeners) listener()
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    set: (bulk: BulkState) => {
      if (!snapshot.stopped) update({ bulk })
    },
    addLabels: (labels: Readonly<Record<string, string>>) => update({ labels: { ...snapshot.labels, ...labels } }),
    /** The session is over: the current request may finish, nothing after it is sent, and no new batch starts. */
    stop: () => update({ stopped: true }),
    run: (action: BulkAction, targets: readonly BulkTarget[]): Effect.Effect<BulkRun | null> =>
      Effect.gen(function* () {
        if (snapshot.stopped) return null
        update({ bulk: { phase: "running", action, targets } })
        const run = yield* runBulk(targets, action, post, () => snapshot.stopped)
        update({ bulk: { phase: "done", action, targets, run } })
        return run
      }),
  }
}

export type BulkRunner = ReturnType<typeof createBulkRunner>

export function validRejectNote(note: string): string | null {
  const trimmed = note.trim()
  return trimmed.length === 0 || trimmed.length > REJECT_NOTE_MAX ? null : trimmed
}

export function bulkBody(target: BulkTarget, action: BulkAction): DecideBody {
  switch (action.kind) {
    case "approve":
      return { id: target.id, action: "approve", evidence: target.evidence }
    case "reject":
      return { id: target.id, action: "reject", note: action.note }
    default: {
      const _exhaustive: never = action
      return _exhaustive
    }
  }
}

const failureOutcome = (status: number): BulkOutcome => {
  if (status === 409) return "conflict"
  if (status === 404) return "missing"
  if (status === 0 || (status >= 500 && status <= 599)) return "uncertain"
  return "refused"
}

/** One request at a time through the existing single-report decision. Stops at the first 401. */
export const runBulk = (
  targets: readonly BulkTarget[],
  action: BulkAction,
  post: BulkPost,
  /** True once the session is known to be over (a 401 elsewhere): nothing more is sent. */
  shouldStop: () => boolean = () => false,
): Effect.Effect<BulkRun> =>
  Effect.gen(function* () {
    const results: BulkResult[] = []
    let sessionExpired = false
    for (const target of targets) {
      if (!sessionExpired && shouldStop()) sessionExpired = true
      if (sessionExpired) {
        results.push({ id: target.id, outcome: "skipped" })
        continue
      }
      const outcome = yield* post(bulkBody(target, action)).pipe(
        Effect.match({
          onSuccess: (result): BulkOutcome =>
            result.changed ? (action.kind === "approve" ? "approved" : "rejected") : "unchanged",
          onFailure: (failure): BulkOutcome => {
            const status = failure instanceof LaporanClientError ? failure.status : 0
            if (status === 401) {
              sessionExpired = true
              return "skipped"
            }
            return failureOutcome(status)
          },
        }),
      )
      results.push({ id: target.id, outcome })
    }
    return { results, sessionExpired }
  })

export const isRetryable = (outcome: BulkOutcome): boolean => outcome === "uncertain" || outcome === "refused"

/** Only reports whose result is not known or was refused; settled and changed reports are never resent. */
export function retryTargets(results: readonly BulkResult[], targets: readonly BulkTarget[]): BulkTarget[] {
  const retry = new Set(results.filter((result) => isRetryable(result.outcome)).map((result) => result.id))
  return targets.filter((target) => retry.has(target.id))
}

export function bulkOutcomeLabel(outcome: BulkOutcome): string {
  switch (outcome) {
    case "approved":
      return "Diterima"
    case "rejected":
      return "Ditolak"
    case "unchanged":
      return "Sudah diputuskan sebelumnya, tidak diubah"
    case "conflict":
      return "Status sudah berubah, tidak diterapkan"
    case "missing":
      return "Laporan tidak ditemukan"
    case "uncertain":
      return "Hasil belum pasti, coba lagi"
    case "refused":
      return "Permintaan ditolak server"
    case "skipped":
      return "Tidak diproses, sesi berakhir"
    default: {
      const _exhaustive: never = outcome
      return _exhaustive
    }
  }
}
