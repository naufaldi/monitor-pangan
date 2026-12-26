import { useCallback, useMemo, useState } from "react"
import { createFileRoute } from "@tanstack/react-router"

import { ChartHighlights } from "#/components/ChartHighlights.tsx"
import { ChartSummaryStrip } from "#/components/ChartSummaryStrip.tsx"
import { CommoditySelect } from "#/components/CommoditySelect.tsx"
import { CsvButton } from "#/components/CsvButton.tsx"
import { MoversList } from "#/components/MoversList.tsx"
import { TrendChart } from "#/components/TrendChart.tsx"
import { COMMODITIES } from "#/data/catalog.ts"
import { fetchTrend } from "#/data/api-client.ts"
import { usePriceRequest } from "#/data/price-request.ts"
import { isSnapshotLoaded, latestLiveDate, liveSurveyDates, provider } from "#/data/provider.ts"
import { usePageSourceNote, useVintage } from "#/data/vintage.tsx"
import { chartHighlights, chartStrip, isThinProvince, limitedProvinceCopy } from "#/lib/chart-summary.ts"
import { DEFAULT_TIMEFRAME, TIMEFRAMES, timeframeById, windowRange } from "#/lib/chart-window.ts"
import { parseTrendSearch } from "#/lib/commodity-search.ts"
import { commodityMovers, resolutionLabel } from "#/lib/movers.ts"
import { trendCsv } from "#/lib/price-csv.ts"
import { priceTagCopy } from "#/lib/price-tag.ts"
import { INITIAL_SETTLE, nextSettle } from "#/lib/settled-change.ts"
import { formatDateShort, formatPrice, formatSeriesDate } from "#/lib/format.ts"
import { seoLinks, seoMeta, seoScripts } from "#/seo.ts"
import {
  Button,
  FieldSelect,
  PageHeader,
  PageShell,
  SegmentedControl,
  StickyToolbar,
  StatusMessage,
  cn,
  controlFeedback,
  focusRing,
  tableClass,
  tdClass,
  thClass,
} from "@monitor-pangan/ui"

export const Route = createFileRoute("/tren")({
  ssr: false,
  head: () => ({
    meta: seoMeta("tren"),
    links: seoLinks("tren"),
    scripts: seoScripts("tren"),
  }),
  validateSearch: (search: Record<string, unknown>) => parseTrendSearch(search),
  component: TrenPage,
})

/** Commodity trend view with region filter and movers. */
function TrenPage() {
  const rev = useVintage()
  const sourceNote = usePageSourceNote(latestLiveDate())
  const dates = useMemo(() => liveSurveyDates(), [rev])
  const provinces = useMemo(() => provider.provinces(), [])
  const search = parseTrendSearch(Route.useSearch())
  const navigate = Route.useNavigate()
  const commodityId = search.komoditas ?? COMMODITIES[0]?.id ?? ""
  const regionCode = search.provinsi ?? null
  const timeframe = search.rentang ?? DEFAULT_TIMEFRAME
  const chip = timeframeById(timeframe) ?? timeframeById(DEFAULT_TIMEFRAME) ?? TIMEFRAMES[3]!
  const { from, to } = windowRange(dates, chip.days)
  const dataSpan =
    dates.length > 0 ? `${formatDateShort(dates[0]!)} – ${formatDateShort(dates[dates.length - 1]!)}` : ""

  const setCommodityId = (id: string) => {
    void navigate({ search: (prev) => ({ ...prev, komoditas: id }) })
  }

  const cached = useMemo(() => {
    const requestedDates = dates.filter((date) => date >= from && date <= to)
    const loaded = requestedDates.length > 0 && requestedDates.every((date) => isSnapshotLoaded(date, commodityId))
    return chip.resolution !== "day" || loaded
      ? provider.trend(commodityId, regionCode, { from, to, resolution: chip.resolution })
      : null
  }, [commodityId, regionCode, from, to, chip.resolution, dates, rev])
  const load = useCallback(
    () => fetchTrend(commodityId, regionCode, { from, to, resolution: chip.resolution }),
    [commodityId, regionCode, from, to, chip.resolution],
  )
  const { request, retry } = usePriceRequest(
    `${commodityId}:${regionCode ?? ""}:${from}:${to}:${chip.resolution}:${rev}`,
    cached,
    load,
  )
  const series = request.status === "ready" ? request.data : null

  const province = provinces.find((p) => p.code === regionCode) ?? null
  const focusPoints = series?.selected ?? series?.national ?? []
  const strip = useMemo(() => chartStrip(focusPoints), [focusPoints])
  const highlights = useMemo(() => chartHighlights(focusPoints), [focusPoints])
  const limitedCopy =
    province != null && series != null && isThinProvince(series.selected, series.national)
      ? limitedProvinceCopy(province.name)
      : null

  const commodity = COMMODITIES.find((c) => c.id === commodityId) ?? null
  const tagHeading = `${commodity?.name ?? commodityId} · ${province?.name ?? "Nasional"}`
  const settledKey = series != null ? `${commodityId}|${regionCode ?? ""}|${timeframe}` : null
  const [settle, setSettle] = useState(INITIAL_SETTLE)
  const nextSettleState = nextSettle(settle, settledKey)
  if (nextSettleState !== settle) setSettle(nextSettleState)
  const announcement =
    series == null ? "" : (priceTagCopy(strip, series.unit, series.range.resolution, tagHeading)?.announcement ?? "")

  const moverRange = `${formatDateShort(from)} – ${formatDateShort(to)}`
  const movers = useMemo(
    () => commodityMovers(COMMODITIES, regionCode, { from, to, resolution: chip.resolution }, provider.trend),
    [regionCode, from, to, chip.resolution, rev],
  )
  const tableRows = useMemo(() => {
    if (series == null) return []
    const selectedByDate = new Map((series.selected ?? []).map((p) => [p.date, p.price]))
    return series.national.map((point) => ({
      date: point.date,
      national: point.price,
      selected: selectedByDate.get(point.date),
    }))
  }, [series])
  const csvFile = useMemo(
    () => (series == null ? null : trendCsv(series, province, timeframe)),
    [series, province, timeframe],
  )

  return (
    <PageShell>
      <PageHeader
        title="Tren"
        accent="harga"
        description={dataSpan && `Arsip: ${dataSpan}`}
        actions={<CsvButton file={csvFile} />}
      />
      <StickyToolbar>
        <div className="min-w-52 flex-1">
          <CommoditySelect commodities={COMMODITIES} value={commodityId} onChange={setCommodityId} />
        </div>
        <FieldSelect
          label="Provinsi"
          value={regionCode ?? ""}
          onChange={(e) => {
            void navigate({ search: (previous) => ({ ...previous, provinsi: e.target.value || undefined }) })
          }}
          wrapperClassName="min-w-48 flex-1"
        >
          <option value="">Nasional</option>
          {provinces.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </FieldSelect>
        <SegmentedControl
          label="Rentang waktu"
          options={TIMEFRAMES.map((t) => ({ value: t.id, label: t.label }))}
          value={timeframe}
          onChange={(rentang) => {
            void navigate({ search: (previous) => ({ ...previous, rentang }) })
          }}
        />
      </StickyToolbar>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 gap-4">
          {request.status === "loading" ? (
            <StatusMessage tone="loading" title="Memuat tren…">
              Mengambil seluruh harga PIHPS untuk rentang ini.
            </StatusMessage>
          ) : request.status === "error" ? (
            <StatusMessage
              tone="error"
              title={request.kind === "coverage" ? "Riwayat tren belum tersedia" : "Tren gagal dimuat"}
              action={<Button onClick={retry}>Coba lagi</Button>}
            >
              {request.kind === "coverage"
                ? "Cakupan survei untuk rentang ini belum dapat dipastikan."
                : "Periksa koneksi lalu coba lagi."}
            </StatusMessage>
          ) : series == null || series.national.length === 0 ? (
            <StatusMessage tone="empty" title="Tidak ada data">
              Survei PIHPS tidak memuat harga untuk rentang dan komoditas ini.
            </StatusMessage>
          ) : (
            <>
              <ChartSummaryStrip
                strip={strip}
                unit={series.unit}
                commodityId={commodityId}
                heading={tagHeading}
                limitedCopy={limitedCopy}
                resolution={series.range.resolution}
                settleKey={settle.animate ? settle.key : null}
              />
              <TrendChart series={series} />
              <ChartHighlights highlights={highlights} unit={series.unit} resolution={series.range.resolution} />
            </>
          )}

          {series != null && tableRows.length > 0 ? (
            <details className="min-w-0 text-sm">
              <summary
                className={cn(
                  "min-h-11 w-fit content-center rounded-lg px-2 font-semibold text-slate hover:bg-muted active:bg-selected",
                  controlFeedback,
                  focusRing,
                )}
              >
                Lihat semua harga
              </summary>
              <div className="mt-2 overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass("start")}>Tanggal</th>
                      <th className={thClass("end")}>Nasional</th>
                      {series.selected != null ? <th className={thClass("end")}>Provinsi</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((row) => (
                      <tr key={row.date} className="border-t border-hairline">
                        <td className={tdClass("start")}>{formatSeriesDate(row.date, series.range.resolution)}</td>
                        <td className={tdClass("end", "font-semibold")}>{formatPrice(row.national, series.unit)}</td>
                        {series.selected != null ? (
                          <td className={tdClass("end")}>
                            {row.selected == null ? "–" : formatPrice(row.selected, series.unit)}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </div>

        <MoversList
          items={movers}
          activeId={commodityId}
          onSelect={setCommodityId}
          rangeLabel={moverRange}
          scopeLabel={province?.name ?? "Nasional"}
          aggregationLabel={resolutionLabel(chip.resolution)}
          totalCount={COMMODITIES.length}
        />
      </div>

      <footer className="pb-6 text-xs text-slate">
        Tren membandingkan rata-rata survei {province?.name ?? "nasional"}. Pergerakan memakai observasi yang sudah
        tersedia di aplikasi; tanggal awal dan akhir aktual tercantum pada tiap komoditas. {sourceNote}
      </footer>
    </PageShell>
  )
}
