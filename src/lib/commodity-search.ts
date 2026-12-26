import { COMMODITIES } from "#/data/catalog.ts"
import { Schema } from "effect"
import { CivilDateSchema } from "#/data/price-schema.ts"
import { REGION_ROWS } from "#/data/pihps-catalog.ts"
import { provider } from "#/data/snapshot-provider.ts"
import { nationalOnlyCommodity } from "#/data/sp2kp-catalog.ts"
import { TIMEFRAMES, type TimeframeId } from "./chart-window.ts"

export type CommoditySearch = {
  komoditas?: string
}

export type ProvinceSearch = CommoditySearch & { provinsi?: string }
export type HomeSearch = ProvinceSearch & { tanggal?: string }
export type TrendSearch = ProvinceSearch & { rentang?: TimeframeId }
export type OverviewSearch = CommoditySearch & { provinsi: string }

export const DEFAULT_PROVINCE = "31"
const ProvinceCodeSchema = Schema.String.pipe(Schema.filter((code) => REGION_ROWS.some(([region]) => region === code)))
const TimeframeSchema = Schema.Literal(...TIMEFRAMES.map((timeframe) => timeframe.id))

/** Geography is valid even when PIHPS has no observations for it. */
export function parseProvinceSearch(search: Record<string, unknown>): ProvinceSearch {
  const commodity = parseCommoditySearch(search)
  // TanStack JSON-parses unquoted query values, so ?provinsi=31 arrives as 31.
  const province =
    typeof search.provinsi === "number" && Number.isSafeInteger(search.provinsi)
      ? String(search.provinsi)
      : search.provinsi
  return Schema.is(ProvinceCodeSchema)(province) ? { ...commodity, provinsi: province } : commodity
}

export function parseTrendSearch(search: Record<string, unknown>): TrendSearch {
  const context = parseProvinceSearch(search)
  return Schema.is(TimeframeSchema)(search.rentang) ? { ...context, rentang: search.rentang } : context
}

export function parseOverviewSearch(search: Record<string, unknown>): OverviewSearch {
  const context = parseProvinceSearch(search)
  return { ...context, provinsi: context.provinsi ?? DEFAULT_PROVINCE }
}

/**
 * Peta also offers the national-only HNT staples, but only while no province is selected: a province
 * has no HNT price, so a province in the URL wins and the national-only commodity is dropped.
 */
export function parseHomeLocationSearch(search: Record<string, unknown>): ProvinceSearch {
  const context = parseProvinceSearch(search)
  const national = typeof search.komoditas === "string" ? nationalOnlyCommodity(search.komoditas) : undefined
  return national != null && context.provinsi == null ? { ...context, komoditas: national.id } : context
}

/** Home alone owns a selectable civil-date search parameter. */
export function parseHomeSearch(
  search: Record<string, unknown>,
  dates: readonly string[] = provider.dates(),
): HomeSearch {
  const commodity = parseHomeLocationSearch(search)
  return Schema.is(CivilDateSchema)(search.tanggal) && dates.includes(search.tanggal)
    ? { ...commodity, tanggal: search.tanggal }
    : commodity
}

/** Choosing a province, or going back to national (null), clears a commodity that has no price there. */
export function selectHomeProvince<S extends HomeSearch>(search: S, code: string | null): S {
  const national = code != null && nationalOnlyCommodity(search.komoditas) != null
  return { ...search, provinsi: code ?? undefined, ...(national ? { komoditas: undefined } : {}) }
}

export function homeSelectedDate(search: HomeSearch, dates: readonly string[], latest: string): string {
  return search.tanggal != null && dates.includes(search.tanggal) ? search.tanggal : latest
}

/** Keep only a known commodity id from the URL search object. */
export function parseCommoditySearch(search: Record<string, unknown>): CommoditySearch {
  const raw = search.komoditas
  if (typeof raw !== "string") return {}
  const known = COMMODITIES.some((c) => c.id === raw)
  return known ? { komoditas: raw } : {}
}
