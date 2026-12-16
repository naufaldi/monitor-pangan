import { formatDateLong } from "#/lib/format.ts"
import { COMMODITIES, MOCK_DATES, type Commodity } from "./catalog.ts"
import { freshDates, freshPrice } from "./fresh-prices.ts"
import { loadProvinces } from "./geo.ts"
import { summarizePrices } from "./price-summary.ts"
import { LIVE_PRICES } from "./prices.gen.ts"
import { SNAPSHOT_META } from "./snapshot.gen.ts"

export type PriceRow = {
  regionCode: string
  price: number | null
}

export type Snapshot = {
  date: string
  commodity: Commodity
  nationalAvg: number | null
  pricedCount: number
  rows: PriceRow[]
}

/** Deterministic 0..1 hash for stable mock values across reloads. */
function hash01(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 10000) / 10000
}

function mockPrice(
  commodity: Commodity,
  regionCode: string,
  dateIndex: number,
): number {
  const spread = hash01(`${commodity.id}:${regionCode}`) - 0.5
  const drift = (hash01(`${commodity.id}:${dateIndex}`) - 0.5) * 0.04
  const value = commodity.anchor * (1 + spread * 0.24 + drift)
  return Math.round(value / 50) * 50
}

const provinces = loadProvinces()

const availableDates = SNAPSHOT_META.dates.length > 0 ? [...SNAPSHOT_META.dates].sort() : MOCK_DATES
const bakedDates = SNAPSHOT_META.liveDates.length > 0 ? SNAPSHOT_META.liveDates : availableDates

function isFreshDate(date: string): boolean {
  return freshDates().includes(date)
}

/** Live PIHPS survey day. Sample/mock fill is only allowed when this is false. */
export function isOfficialSurveyDate(date: string): boolean {
  return isFreshDate(date) || (SNAPSHOT_META.pricesLive && SNAPSHOT_META.liveDates.includes(date))
}

/** Metadata alone does not load prices. Partial observed coverage counts as loaded. */
export function isSnapshotLoaded(date: string, commodityId?: string): boolean {
  const commodities = commodityId == null
    ? COMMODITIES
    : COMMODITIES.filter((commodity) => commodity.id === commodityId)
  if (commodities.length === 0) return false
  if (!isOfficialSurveyDate(date)) return availableDates.includes(date)
  const fresh = isFreshDate(date)
  return commodities.some((commodity) => provinces.some((province) => {
    const key = `${date}:${commodity.id}:${province.code}`
    const price = fresh ? freshPrice(key) : LIVE_PRICES[key]
    return price != null && Number.isFinite(price) && price > 0
  }))
}

/** Newest date with at least one live price. Empty survey days are skipped. */
export function latestLiveDate(): string {
  const live = liveSurveyDates()
  return live[live.length - 1] ?? ""
}

/** Survey days used for live charts — sample/mock dates are excluded. */
export function liveSurveyDates(): string[] {
  return [...new Set([...bakedDates, ...freshDates()])].sort()
}

function buildSnapshot(date: string, commodityId: string): Snapshot {
  const commodity =
    COMMODITIES.find((c) => c.id === commodityId) ?? COMMODITIES[0]!
  const live = isOfficialSurveyDate(date)
  const fresh = isFreshDate(date)
  const dateIndex = live ? 0 : Math.max(0, availableDates.indexOf(date))
  const rows = provinces.map((p) => {
    const key = `${date}:${commodity.id}:${p.code}`
    const fromFresh = freshPrice(key)
    if (fresh) return { regionCode: p.code, price: fromFresh ?? null }
    const fromLive = fromFresh ?? LIVE_PRICES[key]
    return {
      regionCode: p.code,
      price: fromLive ?? (live ? null : mockPrice(commodity, p.code, dateIndex)),
    }
  })
  return { date, commodity, ...summarizePrices(rows), rows }
}

export const provider = {
  dates: liveSurveyDates,
  provinces: () => provinces,
  snapshot: buildSnapshot,
}

/**
 * Badge label for the header. Live when the date has scraped prices,
 * sample fallback otherwise.
 */
export function dataBadge(date: string): string {
  if (isOfficialSurveyDate(date)) return `Data ${formatDateLong(date)} · PIHPS eceran`
  return "Data contoh"
}

/** Sample data is a warning; an official PIHPS date is informational. */
export function dataBadgeTone(badge: string): "ember" | "neutral" {
  return badge === "Data contoh" ? "ember" : "neutral"
}

/**
 * Footer sentence for the PIHPS day on screen.
 * The "not today" clause is only true when that civil date is before `today` (Asia/Jakarta).
 */
export function pageSourceNote(date: string, today: string): string {
  if (isOfficialSurveyDate(date)) {
    const sentence = `Harga dari PIHPS: ${formatDateLong(date)}.`
    if (date < today) return `${sentence} Bukan harga hari ini.`
    return sentence
  }
  return "Angka di halaman ini data contoh untuk pengembangan UI — bukan data resmi."
}
