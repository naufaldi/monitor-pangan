import type { Snapshot, TrendDirection } from "#/data/provider.ts"
import { formatDateShort, trendDirection } from "./format.ts"

/** What the independent request for the previous survey has produced so far. */
export type PreviousSnapshot =
  | { status: "none" }
  | { status: "loading"; date: string }
  | { status: "error"; date: string }
  | { status: "ready"; snapshot: Snapshot }

export type NoPairReason = "earliest" | "missing" | "failed" | "sample"

export type SurveyChange =
  | {
      kind: "pair"
      prevDate: string
      rp: number
      pct: number
      direction: TrendDirection
      coverage: { now: number; prev: number }
    }
  | { kind: "pending"; prevDate: string }
  | { kind: "none"; reason: NoPairReason; prevDate: string | null }

/** The survey date immediately before the chosen one. Dates are survey days only, so weekends never appear. */
export function previousSurveyDate(dates: readonly string[], chosen: string): string | null {
  const index = dates.indexOf(chosen)
  if (index <= 0) return null
  return dates[index - 1] ?? null
}

function scopePrice(snapshot: Snapshot, regionCode: string | null): number | null {
  const price =
    regionCode == null
      ? snapshot.nationalAvg
      : (snapshot.rows.find((row) => row.regionCode === regionCode)?.price ?? null)
  return price != null && Number.isFinite(price) && price > 0 ? price : null
}

/**
 * Change since the previous survey for the same commodity, unit, scope and official source.
 * Anything that cannot be compared honestly is a reason, never a zero.
 */
export function surveyChange(
  current: Snapshot,
  regionCode: string | null,
  previous: PreviousSnapshot,
  isOfficial: (date: string) => boolean,
): SurveyChange {
  switch (previous.status) {
    case "none":
      return { kind: "none", reason: isOfficial(current.date) ? "earliest" : "sample", prevDate: null }
    case "loading":
      return isOfficial(current.date)
        ? { kind: "pending", prevDate: previous.date }
        : { kind: "none", reason: "sample", prevDate: previous.date }
    case "error":
      return { kind: "none", reason: isOfficial(current.date) ? "failed" : "sample", prevDate: previous.date }
    case "ready": {
      const prev = previous.snapshot
      if (!isOfficial(current.date) || !isOfficial(prev.date))
        return { kind: "none", reason: "sample", prevDate: prev.date }
      if (
        prev.date >= current.date ||
        prev.commodity.id !== current.commodity.id ||
        prev.commodity.unit !== current.commodity.unit
      ) {
        return { kind: "none", reason: "failed", prevDate: prev.date }
      }
      const now = scopePrice(current, regionCode)
      const before = scopePrice(prev, regionCode)
      if (now == null || before == null) return { kind: "none", reason: "missing", prevDate: prev.date }
      const rp = now - before
      const pct = (rp / before) * 100
      return {
        kind: "pair",
        prevDate: prev.date,
        rp,
        pct,
        direction: trendDirection(pct),
        coverage: { now: current.pricedCount, prev: prev.pricedCount },
      }
    }
    default: {
      const _exhaustive: never = previous
      return _exhaustive
    }
  }
}

/** "Belum ada pembanding · …" with the reason a reader can check. */
export function noPairCopy(change: Extract<SurveyChange, { kind: "none" }>, scopeName: string): string {
  const prev = change.prevDate == null ? "" : formatDateShort(change.prevDate)
  switch (change.reason) {
    case "earliest":
      return "Belum ada pembanding · ini survei pertama yang tersedia"
    case "missing":
      return `Belum ada pembanding · tidak ada harga ${scopeName} pada ${prev}`
    case "failed":
      return `Belum ada pembanding · survei ${prev} gagal dimuat`
    case "sample":
      return "Belum ada pembanding · data contoh tidak dibandingkan"
    default: {
      const _exhaustive: never = change.reason
      return _exhaustive
    }
  }
}
