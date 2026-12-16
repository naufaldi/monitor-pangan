import { mondayOf, monthBucket } from "#/lib/civil-date.ts"
import { trendDirection } from "#/lib/format.ts"
import { COMMODITIES, type Commodity, type PriceUnit } from "./catalog.ts"
import { freshDates } from "./fresh-prices.ts"
import { liveSurveyDates, provider as snapshots, type Snapshot } from "./snapshot-provider.ts"
import { TREND_MONTHLY, TREND_MONTHS, TREND_WEEKLY, TREND_WEEKS } from "./trends.gen.ts"

export * from "./snapshot-provider.ts"

export type TrendPoint = {
  date: string
  price: number
}

export type TrendDirection = "up" | "down" | "flat"

export type TrendResolution = "day" | "week" | "month"

export type TrendRange = {
  from: string
  to: string
  resolution: TrendResolution
}

export type TrendSeries = {
  commodity: Commodity
  unit: PriceUnit
  national: TrendPoint[]
  selected: TrendPoint[] | null
  changePct: number
  direction: TrendDirection
  range: TrendRange
}

/**
 * Data contract the UI renders against. The real pipeline (Effect + D1)
 * will implement this same interface, so no UI rework is needed later.
 */
export interface PriceDataProvider {
  dates(): string[]
  provinces(): { code: string; name: string }[]
  snapshot(date: string, commodityId: string): Snapshot
  trend(
    commodityId: string,
    regionCode?: string | null,
    range?: Partial<TrendRange>,
  ): TrendSeries
}

/**
 * National vs selected-region price path over a date window. Day resolution
 * reads live daily prices. Week and month resolutions read the precomputed
 * backfill bundles, which stay small no matter how many years are scraped.
 */
function seriesTrend(
  commodity: Commodity,
  regionCode: string | null | undefined,
  range: TrendRange,
  labels: string[],
  store: Record<string, (number | null)[]>,
): TrendSeries | null {
  const natKey = `${commodity.id}|nasional`;
  const nat = store[natKey];
  if (nat == null) return null;
  const national: TrendPoint[] = [];
  const selectedPoints: TrendPoint[] = [];
  const wantSelected = regionCode != null && regionCode !== "";
  const sel = wantSelected ? (store[`${commodity.id}|${regionCode}`] ?? []) : [];
  for (let i = 0; i < labels.length; i++) {
    const date = labels[i]!;
    if (date < range.from || date > range.to) continue;
    const price = nat[i];
    if (price == null) continue;
    national.push({ date, price });
    if (wantSelected) {
      const sp = sel[i];
      if (sp != null) selectedPoints.push({ date, price: sp });
    }
  }
  if (national.length === 0) return null;
  return trendSeries(commodity, range, national, wantSelected ? selectedPoints : null)
}

function meanRounded(values: readonly number[]): number | null {
  if (values.length === 0) return null
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length / 50) * 50
}

function upsertPoint(points: TrendPoint[], date: string, price: number): void {
  const index = points.findIndex((point) => point.date === date)
  if (index >= 0) points[index] = { date, price }
  else points.push({ date, price })
}

/**
 * Week and month bundles are baked through the static snapshot. Days that
 * arrived from D1 are folded into the open bucket so the long chart is not
 * stuck on the old average.
 */
function foldFreshPeriods(
  series: TrendSeries,
  commodity: Commodity,
  regionCode: string | null | undefined,
  resolution: "week" | "month",
  requested: TrendRange,
): TrendSeries {
  if (freshDates().length === 0) return series
  const keyOf = resolution === "month" ? monthBucket : mondayOf
  const keys = [...new Set(freshDates().map(keyOf))]
    .filter((key) => key >= requested.from && key <= requested.to)
    .sort()
  if (keys.length === 0) return series
  const survey = liveSurveyDates().filter((date) => date >= requested.from && date <= requested.to)
  const wantSelected = regionCode != null && regionCode !== ""
  const national = series.national.map((point) => ({ ...point }))
  const selected = series.selected == null ? null : series.selected.map((point) => ({ ...point }))
  for (const key of keys) {
    const days = survey.filter((date) => keyOf(date) === key)
    const nationalValues: number[] = []
    const selectedValues: number[] = []
    for (const day of days) {
      const snap = snapshots.snapshot(day, commodity.id)
      if (snap.nationalAvg != null) nationalValues.push(snap.nationalAvg)
      if (!wantSelected) continue
      const price = snap.rows.find((row) => row.regionCode === regionCode)?.price
      if (price != null) selectedValues.push(price)
    }
    const nationalPrice = meanRounded(nationalValues)
    if (nationalPrice == null) continue
    upsertPoint(national, key, nationalPrice)
    if (selected != null) {
      const selectedPrice = meanRounded(selectedValues)
      if (selectedPrice != null) upsertPoint(selected, key, selectedPrice)
    }
  }
  national.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  selected?.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return trendSeries(commodity, requested, national, selected)
}

function buildTrend(
  commodityId: string,
  regionCode?: string | null,
  range?: Partial<TrendRange>,
): TrendSeries {
  const commodity =
    COMMODITIES.find((c) => c.id === commodityId) ?? COMMODITIES[0]!
  const allDates = liveSurveyDates()
  const requested: TrendRange = {
    from: range?.from ?? allDates[0],
    to: range?.to ?? allDates[allDates.length - 1],
    resolution: range?.resolution ?? "day",
  }
  if (requested.resolution === "week") {
    const hit = seriesTrend(commodity, regionCode, requested, TREND_WEEKS, TREND_WEEKLY);
    if (hit != null) return foldFreshPeriods(hit, commodity, regionCode, "week", requested);
  }
  if (requested.resolution === "month") {
    const hit = seriesTrend(commodity, regionCode, requested, TREND_MONTHS, TREND_MONTHLY);
    if (hit != null) return foldFreshPeriods(hit, commodity, regionCode, "month", requested);
  }
  const dates = allDates.filter(
    (d) => d >= requested.from && d <= requested.to,
  )
  const national: TrendPoint[] = []
  const selectedPoints: TrendPoint[] = []
  const wantSelected = regionCode != null && regionCode !== ""
  for (const date of dates) {
    const snap = snapshots.snapshot(date, commodity.id)
    if (snap.nationalAvg == null) continue
    national.push({ date, price: snap.nationalAvg })
    if (wantSelected) {
      const row = snap.rows.find((r) => r.regionCode === regionCode)
      if (row?.price != null) selectedPoints.push({ date, price: row.price })
    }
  }
  return trendSeries(commodity, requested, national, wantSelected ? selectedPoints : null)
}

function trendSeries(
  commodity: Commodity,
  range: TrendRange,
  national: TrendPoint[],
  selected: TrendPoint[] | null,
): TrendSeries {
  const first = national[0]
  const last = national[national.length - 1]
  const changePct =
    first == null || last == null || first.price === 0
      ? 0
      : ((last.price - first.price) / first.price) * 100
  return {
    commodity,
    unit: commodity.unit,
    national,
    selected,
    changePct,
    direction: trendDirection(changePct),
    range,
  }
}

export const provider: PriceDataProvider = {
  ...snapshots,
  trend: buildTrend,
}
