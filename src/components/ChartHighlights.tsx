import { Delta, StatusMessage, cardClass, eyebrowClass } from "@monitor-pangan/ui"
import type { PriceUnit } from "#/data/catalog.ts"
import type { ChartHighlights as Highlights, ChartMove } from "#/lib/chart-summary.ts"
import type { TrendResolution } from "#/data/provider.ts"
import { formatPct, formatRupiah, formatSeriesDate, trendDirection } from "#/lib/format.ts"

type ChartHighlightsProps = {
  highlights: Highlights
  unit: PriceUnit
  resolution: TrendResolution
}

function MoveBody({ move, unit, resolution }: { move: ChartMove; unit: PriceUnit; resolution: TrendResolution }) {
  return (
    <>
      <p className="mt-1 text-sm">
        <Delta direction={trendDirection(move.pct)} className="font-bold">
          {formatPct(move.pct)} · {formatRupiah(move.rp, true)}/{unit}
        </Delta>
      </p>
      <p className="tabular-nums text-xs text-slate">
        {formatSeriesDate(move.from.date, resolution)} → {formatSeriesDate(move.to.date, resolution)}
      </p>
    </>
  )
}

/** Names the interval between the two latest points, so it is not read as the whole window. */
export function latestMoveTitle(resolution: TrendResolution): string {
  switch (resolution) {
    case "day":
      return "Dua observasi terakhir"
    case "week":
      return "Dua minggu terakhir"
    case "month":
      return "Dua bulan terakhir"
    default: {
      const _exhaustive: never = resolution
      return _exhaustive
    }
  }
}

function HighlightCard({
  title,
  move,
  empty,
  unit,
  resolution,
}: {
  title: string
  move: ChartMove | null
  empty: string
  unit: PriceUnit
  resolution: TrendResolution
}) {
  return (
    <article className={cardClass("md")}>
      <h3 className={eyebrowClass}>{title}</h3>
      {move == null ? (
        <StatusMessage tone="empty" title={empty} bare className="mt-1 px-0 py-0" />
      ) : (
        <MoveBody move={move} unit={unit} resolution={resolution} />
      )}
    </article>
  )
}

/** Extremes inside the selected window, kept apart from the move between the two latest points. */
export function ChartHighlights({ highlights, unit, resolution }: ChartHighlightsProps) {
  return (
    <section aria-label="Sorotan pergerakan" className="grid gap-3 sm:grid-cols-3">
      <div className="grid content-start gap-2 sm:col-span-2">
        <h2 className="text-xs font-semibold text-slate">Dalam rentang dipilih</h2>
        <div className="grid grid-cols-2 gap-3">
          <HighlightCard
            title="Naik terbesar"
            move={highlights.naikTerbesar}
            empty="Tidak ada kenaikan di rentang ini."
            unit={unit}
            resolution={resolution}
          />
          <HighlightCard
            title="Turun terbesar"
            move={highlights.turunTerbesar}
            empty="Tidak ada penurunan di rentang ini."
            unit={unit}
            resolution={resolution}
          />
        </div>
      </div>
      <div className="grid content-start gap-2">
        <h2 className="text-xs font-semibold text-slate">Observasi terakhir</h2>
        <HighlightCard
          title={latestMoveTitle(resolution)}
          move={highlights.terakhir}
          empty="Belum ada pergerakan."
          unit={unit}
          resolution={resolution}
        />
      </div>
    </section>
  )
}
