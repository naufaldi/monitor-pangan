import type { Relation } from "@monitor-pangan/ui"
import type { PriceUnit } from "#/data/catalog.ts"
import { formatPrice, formatRupiah } from "./format.ts"

export type NationalComparison = {
  relation: Relation
  /** Province price minus the national mean, rupiah per unit. */
  rp: number
  pct: number
}

/** Same ±0.05% band as price changes, so "equal" means the same thing everywhere. */
const EQUAL_BAND_PCT = 0.05

/** Compare one observed province price with the national mean of priced provinces. Null when either is missing. */
export function nationalComparison(price: number | null, average: number | null): NationalComparison | null {
  if (price == null || !(price > 0) || average == null || !(average > 0)) return null
  const rp = price - average
  const pct = (rp / average) * 100
  const relation: Relation = pct > EQUAL_BAND_PCT ? "above" : pct < -EQUAL_BAND_PCT ? "below" : "equal"
  return { relation, rp, pct }
}

/** "Rp 3.600/kg di atas rata-rata nasional". */
export function nationalComparisonText(comparison: NationalComparison, unit: PriceUnit): string {
  switch (comparison.relation) {
    case "above":
      return `${formatPrice(Math.abs(comparison.rp), unit)} di atas rata-rata nasional`
    case "below":
      return `${formatPrice(Math.abs(comparison.rp), unit)} di bawah rata-rata nasional`
    case "equal":
      return comparison.rp === 0
        ? "Sama dengan rata-rata nasional"
        : `Setara rata-rata nasional (selisih ${formatRupiah(comparison.rp, true)}/${unit})`
    default: {
      const _exhaustive: never = comparison.relation
      return _exhaustive
    }
  }
}
