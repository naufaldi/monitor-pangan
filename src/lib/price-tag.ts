import type { PriceUnit } from "#/data/catalog.ts"
import type { TrendDirection, TrendResolution } from "#/data/provider.ts"
import type { ChartStrip } from "./chart-summary.ts"
import { formatPct, formatPrice, formatRupiah, formatSeriesDate, formatSeriesRange } from "./format.ts"

export type PriceTagCopy = {
  amount: string
  unit: PriceUnit
  change: { direction: TrendDirection; text: string } | null
  period: string
  announcement: string
}

/** "Turun Rp 1.100/kg (-2,9%)": a word for direction, an unsigned amount, one signed percent. */
export function changeCopy(delta: { pct: number; rp: number; direction: TrendDirection }, unit: PriceUnit): string {
  const pct = formatPct(delta.pct)
  switch (delta.direction) {
    case "up":
      return `Naik ${formatPrice(Math.abs(delta.rp), unit)} (${pct})`
    case "down":
      return `Turun ${formatPrice(Math.abs(delta.rp), unit)} (${pct})`
    case "flat":
      return delta.rp === 0
        ? `Relatif stabil (${pct})`
        : `Relatif stabil · ${formatRupiah(delta.rp, true)}/${unit} (${pct})`
    default: {
      const _exhaustive: never = delta.direction
      return _exhaustive
    }
  }
}

/** Counts only observed points; survey dates are not calendar days. */
export function observationCount(count: number, resolution: TrendResolution): string {
  switch (resolution) {
    case "day":
      return `${count} tanggal survei`
    case "week":
      return `${count} rata-rata mingguan`
    case "month":
      return `${count} rata-rata bulanan`
    default: {
      const _exhaustive: never = resolution
      return _exhaustive
    }
  }
}

/** Text for the trend price tag, or null when nothing was observed. */
export function priceTagCopy(
  strip: ChartStrip,
  unit: PriceUnit,
  resolution: TrendResolution,
  heading: string,
): PriceTagCopy | null {
  if (strip.sekarang == null || strip.awal == null) return null
  const amount = formatRupiah(strip.sekarang.price)
  const change = strip.delta == null ? null : { direction: strip.delta.direction, text: changeCopy(strip.delta, unit) }
  const period =
    strip.kind === "range"
      ? `${formatSeriesRange(strip.awal.date, strip.sekarang.date, resolution)} · ${observationCount(strip.observasi, resolution)}`
      : `${formatSeriesDate(strip.sekarang.date, resolution)} · baru satu observasi`
  const announcement = [`${heading}: ${amount}/${unit}`, change?.text, period].filter(Boolean).join(". ")
  return { amount, unit, change, period, announcement }
}
