import { Delta, PriceTag, Stat, StatList, StatusMessage } from "@monitor-pangan/ui"
import type { PriceUnit } from "#/data/catalog.ts"
import type { ChartStrip } from "#/lib/chart-summary.ts"
import type { TrendResolution } from "#/data/provider.ts"
import { formatPrice, formatSeriesDate } from "#/lib/format.ts"
import { priceTagCopy } from "#/lib/price-tag.ts"
import { CommodityArt, hasCommodityArt } from "./CommodityArt.tsx"

type ChartSummaryStripProps = {
  strip: ChartStrip
  unit: PriceUnit
  resolution: TrendResolution
  commodityId: string
  /** "Bawang Merah · Nasional" */
  heading: string
  limitedCopy?: string | null
  /** Set only after a deliberate, resolved selection change; replays the direction cue. */
  settleKey?: string | null
}

/** Price tag above the chart: latest observed price, change across the observed window, and when. */
export function ChartSummaryStrip({
  strip,
  unit,
  resolution,
  commodityId,
  heading,
  limitedCopy,
  settleKey = null,
}: ChartSummaryStripProps) {
  const copy = priceTagCopy(strip, unit, resolution, heading)
  if (copy == null) {
    return (
      <section aria-label="Ringkasan grafik">
        <StatusMessage tone="empty" title={limitedCopy ?? "Belum ada data tren untuk rentang ini."} />
      </section>
    )
  }

  const extremes =
    strip.termurah != null && strip.termahal != null ? (
      <StatList className="md:grid-cols-1 lg:grid-cols-1">
        <Stat
          label="Termurah"
          value={formatPrice(strip.termurah.price, unit)}
          hint={formatSeriesDate(strip.termurah.date, resolution)}
        />
        <Stat
          label="Termahal"
          value={formatPrice(strip.termahal.price, unit)}
          hint={formatSeriesDate(strip.termahal.date, resolution)}
        />
      </StatList>
    ) : null

  return (
    <PriceTag
      aria-label="Ringkasan grafik"
      label={heading}
      amount={copy.amount}
      unit={copy.unit}
      art={hasCommodityArt(commodityId) ? <CommodityArt commodityId={commodityId} /> : null}
      notice={limitedCopy}
      change={
        copy.change == null ? null : (
          <Delta
            key={settleKey ?? "settled"}
            direction={copy.change.direction}
            settle={settleKey != null}
            className="font-bold"
          >
            {copy.change.text}
          </Delta>
        )
      }
      meta={copy.period}
      stub={extremes}
    />
  )
}
