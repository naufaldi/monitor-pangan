import type { ReactNode } from "react"
import { Comparison } from "@monitor-pangan/ui"
import type { PriceUnit } from "#/data/catalog.ts"
import { formatDateShort, formatPrice } from "#/lib/format.ts"
import { nationalComparison, nationalComparisonText } from "#/lib/national-comparison.ts"

type SelectedProvinceSummaryProps = {
  provinceName: string
  price: number | null
  average: number | null
  unit: PriceUnit
  date: string
  action: ReactNode
}

/** Compact result for the selected province, placed beside the control that selected it. */
export function SelectedProvinceSummary({
  provinceName,
  price,
  average,
  unit,
  date,
  action,
}: SelectedProvinceSummaryProps) {
  const comparison = nationalComparison(price, average)
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
      <div className="min-w-0">
        <p className="tabular-nums">
          <span className="font-semibold">{provinceName}</span>
          {" · "}
          {price == null ? (
            <span className="text-slate">Tidak ada data pada {formatDateShort(date)}</span>
          ) : (
            <span className="font-semibold">{formatPrice(price, unit)}</span>
          )}
        </p>
        {comparison != null ? (
          <p>
            <Comparison relation={comparison.relation}>{nationalComparisonText(comparison, unit)}</Comparison>
          </p>
        ) : null}
      </div>
      {action}
    </div>
  )
}
