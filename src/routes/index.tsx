import { useCallback, useEffect, useMemo, useState } from "react"
import { createFileRoute, Link, useRouterState } from "@tanstack/react-router"
import { Effect } from "effect"
import { Button, PageShell, SectionHeader, StickyToolbar, StatusMessage, buttonClass } from "@monitor-pangan/ui"

import { CommoditySelect } from "#/components/CommoditySelect.tsx"
import { CsvButton } from "#/components/CsvButton.tsx"
import { DatePicker } from "#/components/DatePicker.tsx"
import { MapView } from "#/components/MapView.tsx"
import { MarketBoard } from "#/components/MarketBoard.tsx"
import { NationalHntPrice, useSp2kpNational } from "#/components/NationalHntPrice.tsx"
import { PriceTable } from "#/components/PriceTable.tsx"
import { ProvincePanel } from "#/components/ProvincePanel.tsx"
import { SelectedProvinceSummary } from "#/components/SelectedProvinceSummary.tsx"
import { PriceFreshness, SnapshotCoverage } from "#/components/PriceFreshness.tsx"
import { COMMODITIES } from "#/data/catalog.ts"
import { fetchSnapshot } from "#/data/api-client.ts"
import { usePriceRequest } from "#/data/price-request.ts"
import {
  isOfficialSurveyDate,
  isSnapshotLoaded,
  latestLiveDate,
  provider,
  type Snapshot,
} from "#/data/snapshot-provider.ts"
import { nationalOnlyCommodity, type Sp2kpCommodity } from "#/data/sp2kp-catalog.ts"
import { usePageSourceNote, useToday, useVintage } from "#/data/vintage.tsx"
import {
  homeSelectedDate,
  parseHomeLocationSearch,
  parseHomeSearch,
  selectHomeProvince,
} from "#/lib/commodity-search.ts"
import { homeCommodityOptions, NATIONAL_ONLY_NOTE } from "#/lib/home-commodities.ts"
import { formatDateLong } from "#/lib/format.ts"
import { snapshotCsv } from "#/lib/price-csv.ts"
import { previousSurveyDate, surveyChange, type PreviousSnapshot } from "#/lib/previous-survey.ts"
import { INITIAL_SETTLE, nextSettle } from "#/lib/settled-change.ts"
import { seoLinks, seoMeta, seoScripts } from "#/seo.ts"

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: seoMeta("home"),
    links: seoLinks("home"),
    scripts: seoScripts("home"),
  }),
  validateSearch: (search: Record<string, unknown>) => parseHomeSearch(search),
  component: HomePage,
})

function HomePage() {
  const rev = useVintage()
  const dates = useMemo(() => provider.dates(), [rev])
  const provinces = useMemo(() => provider.provinces(), [])
  // Router merges raw search into matches; validate the object we actually consume.
  const search = parseHomeSearch(Route.useSearch(), dates)
  const navigate = Route.useNavigate()
  const rawDate = useRouterState({ select: (state) => state.location.search.tanggal })
  const date = homeSelectedDate(search, dates, latestLiveDate())
  useEffect(() => {
    if (rawDate != null && parseHomeSearch({ tanggal: rawDate }, dates).tanggal == null) {
      void navigate({ replace: true, search: (previous) => ({ ...previous, tanggal: undefined }) })
    }
  }, [rawDate, dates, navigate])
  // A national-only commodity beside a province (deep link, back button) has no price there: drop it.
  // Read both from the same location; the match search can lag behind it during a navigation.
  const droppedNational = useRouterState({
    select: (state) => {
      const raw: Record<string, unknown> = state.location.search
      return (
        typeof raw.komoditas === "string" &&
        nationalOnlyCommodity(raw.komoditas) != null &&
        parseHomeLocationSearch(raw).komoditas == null
      )
    },
  })
  useEffect(() => {
    if (droppedNational) void navigate({ replace: true, search: (previous) => ({ ...previous, komoditas: undefined }) })
  }, [droppedNational, navigate])
  const commodityId = search.komoditas ?? COMMODITIES[0]?.id ?? ""
  const selectedCode = search.provinsi ?? null
  const setSelectedCode = (code: string | null) => {
    void navigate({ search: (previous) => selectHomeProvince(previous, code), resetScroll: false })
  }

  const setCommodityId = (id: string) => {
    void navigate({ search: (prev) => ({ ...prev, komoditas: id }), resetScroll: false })
  }
  const commodities = useMemo(() => homeCommodityOptions(selectedCode != null), [selectedCode])
  const national = nationalOnlyCommodity(commodityId)
  const sourceNote = usePageSourceNote(date)
  // One request path for both kinds; a national-only staple has no PIHPS snapshot to fetch.
  const pihpsId = national == null ? commodityId : null
  const cached = useMemo(
    () =>
      pihpsId == null
        ? { snapshot: null }
        : isSnapshotLoaded(date, pihpsId)
          ? { snapshot: provider.snapshot(date, pihpsId) }
          : null,
    [date, pihpsId, rev],
  )
  const load = useCallback(
    () =>
      fetchSnapshot(date, commodityId).pipe(Effect.map((snapshot): { snapshot: Snapshot | null } => ({ snapshot }))),
    [date, commodityId],
  )
  const { request, retry } = usePriceRequest<{ snapshot: Snapshot | null }>(
    `${date}:${commodityId}:${rev}`,
    cached,
    load,
  )
  const snapshot = request.status === "ready" ? request.data.snapshot : null
  const previousDate = previousSurveyDate(dates, date)
  const previous = usePreviousSnapshot(pihpsId == null ? null : previousDate, commodityId, rev)
  const backToNational =
    selectedCode == null ? null : (
      <Button variant="rect" onClick={() => setSelectedCode(null)}>
        Kembali ke nasional
      </Button>
    )

  return (
    <PageShell>
      <MarketBoard
        date={date}
        previousDate={previousDate}
        commodityId={commodityId}
        current={snapshot}
        previous={previous}
        onSelect={setCommodityId}
      />
      <PriceFreshness />
      <StickyToolbar>
        <div className="min-w-52 flex-1">
          <CommoditySelect
            commodities={commodities}
            value={commodityId}
            onChange={setCommodityId}
            {...(selectedCode != null ? { note: NATIONAL_ONLY_NOTE } : {})}
          />
        </div>
        {national == null ? (
          <>
            <DatePicker
              dates={dates}
              value={date}
              onChange={(next) => {
                void navigate({
                  search: (previous) => ({ ...previous, tanggal: next === latestLiveDate() ? undefined : next }),
                })
              }}
            />
            <CsvButton file={snapshot == null ? null : snapshotCsv(snapshot, provinces, selectedCode)} />
          </>
        ) : null}
      </StickyToolbar>

      {national != null ? (
        <NationalHome commodity={national} provinces={provinces} onSelectProvince={setSelectedCode} />
      ) : request.status === "loading" ? (
        <StatusMessage tone="loading" title="Memuat harga…" action={backToNational}>
          Mengambil harga PIHPS untuk {formatDateLong(date)}.
        </StatusMessage>
      ) : request.status === "error" ? (
        <StatusMessage
          tone="error"
          title={request.kind === "coverage" ? "Riwayat harga belum tersedia" : "Harga gagal dimuat"}
          action={
            <>
              <Button onClick={retry}>Coba lagi</Button>
              {backToNational}
            </>
          }
        >
          {request.kind === "coverage"
            ? "Cakupan survei untuk pilihan ini belum dapat dipastikan."
            : "Periksa koneksi lalu coba lagi."}
        </StatusMessage>
      ) : snapshot == null || snapshot.pricedCount === 0 ? (
        <StatusMessage tone="empty" title="Tidak ada data" action={backToNational}>
          Survei PIHPS tidak memuat harga untuk tanggal dan komoditas ini.
        </StatusMessage>
      ) : (
        <HomeSnapshot
          snapshotKey={request.key}
          snapshot={snapshot}
          previous={previous}
          provinces={provinces}
          selectedCode={selectedCode}
          onSelect={setSelectedCode}
        />
      )}

      <footer className="pb-6 text-xs text-slate">
        Peta: GeoJSON indonesia-geodata (MIT).{" "}
        {national != null
          ? null
          : request.status === "ready"
            ? `${sourceNote} `
            : `Tanggal dipilih: ${formatDateLong(date)}. Harga belum dimuat. `}
        Sumber resmi: Panel Harga Badan Pangan Nasional, PIHPS Bank Indonesia, dan SP2KP Kemendag untuk harga nasional
        HNT.
      </footer>
    </PageShell>
  )
}

/**
 * National-only HNT staples: one national price with its own survey date and source. The map and table
 * stay unpainted, since no provincial price exists; picking a province there switches to PIHPS.
 */
function NationalHome({
  commodity,
  provinces,
  onSelectProvince,
}: {
  commodity: Sp2kpCommodity
  provinces: { code: string; name: string }[]
  onSelectProvince: (code: string) => void
}) {
  const today = useToday()
  const { request, retry } = useSp2kpNational()
  const series =
    request.status === "ready" ? request.data.series.find((item) => item.commodityId === commodity.id) : undefined
  const rows = useMemo(
    () => provinces.map((province) => ({ regionCode: province.code, name: province.name, price: null })),
    [provinces],
  )
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(23rem,35%)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeader title={`Harga ${commodity.name.toLowerCase()}`} />
          <p className="text-xs text-slate">Harga nasional saja · tanpa data provinsi</p>
        </div>
        <MapView
          snapshotKey={`hnt:${commodity.id}`}
          prices={rows}
          average={null}
          selectedCode={null}
          onSelect={onSelectProvince}
        />
        <NationalHntPrice
          commodity={commodity}
          status={request.status}
          {...(series != null ? { series } : {})}
          today={today}
          provinceFallback={COMMODITIES[0]?.name ?? "PIHPS"}
          onRetry={retry}
        />
      </div>
      <PriceTable
        initialSort="name"
        commodityName={commodity.name}
        date={null}
        rows={rows}
        unit={commodity.unit}
        average={null}
        selectedCode={null}
        onSelect={onSelectProvince}
      />
    </div>
  )
}

/**
 * The previous survey loads on its own request through the same cache and API path as the current one.
 * The current map never waits for it; a stale or failed answer only ever affects the comparison line.
 */
function usePreviousSnapshot(prevDate: string | null, commodityId: string, rev: number): PreviousSnapshot {
  const cached = useMemo(
    () =>
      prevDate == null
        ? { snapshot: null }
        : isSnapshotLoaded(prevDate, commodityId)
          ? { snapshot: provider.snapshot(prevDate, commodityId) }
          : null,
    [prevDate, commodityId, rev],
  )
  const load = useCallback(
    () =>
      prevDate == null
        ? Effect.succeed({ snapshot: null })
        : fetchSnapshot(prevDate, commodityId).pipe(
            Effect.map((snapshot): { snapshot: Snapshot | null } => ({ snapshot })),
          ),
    [prevDate, commodityId],
  )
  const { request } = usePriceRequest<{ snapshot: Snapshot | null }>(
    `previous:${prevDate ?? "none"}:${commodityId}:${rev}`,
    cached,
    load,
  )
  if (prevDate == null) return { status: "none" }
  switch (request.status) {
    case "ready":
      return request.data.snapshot == null ? { status: "none" } : { status: "ready", snapshot: request.data.snapshot }
    case "loading":
      return { status: "loading", date: prevDate }
    case "error":
      return { status: "error", date: prevDate }
    default: {
      const _exhaustive: never = request
      return _exhaustive
    }
  }
}

function HomeSnapshot({
  snapshotKey,
  snapshot,
  previous,
  provinces,
  selectedCode,
  onSelect,
}: {
  snapshotKey: string
  snapshot: Snapshot
  previous: PreviousSnapshot
  provinces: { code: string; name: string }[]
  selectedCode: string | null
  onSelect: (code: string | null) => void
}) {
  const selected = provinces.find((province) => province.code === selectedCode) ?? null
  const selectedPrice = snapshot.rows.find((row) => row.regionCode === selectedCode)?.price ?? null
  const prices = snapshot.rows.flatMap((row) => (row.price == null ? [] : [row.price]))
  const min = prices.length > 0 ? Math.min(...prices) : null
  const max = prices.length > 0 ? Math.max(...prices) : null
  const [source, setSource] = useState<"map" | "table" | null>(null)
  const select = (from: "map" | "table") => (code: string) => {
    setSource(from)
    onSelect(code)
  }
  const trendLink = (className: string) => (
    <Link
      to="/tren"
      search={{ komoditas: snapshot.commodity.id, ...(selectedCode == null ? {} : { provinsi: selectedCode }) }}
      className={buttonClass("rect", false, className)}
    >
      Lihat tren {selected?.name ?? "nasional"}
    </Link>
  )
  const change = surveyChange(snapshot, selectedCode, previous, isOfficialSurveyDate)
  const settledKey = change.kind === "pair" ? `${snapshot.date}|${snapshot.commodity.id}|${selectedCode ?? ""}` : null
  const [settle, setSettle] = useState(INITIAL_SETTLE)
  const nextSettleState = nextSettle(settle, settledKey)
  if (nextSettleState !== settle) setSettle(nextSettleState)
  // One trend link per selection in the accessibility tree: the compact summary beside the trigger owns it,
  // and the tag keeps it only where that summary is not shown (no selection, or a map tap at lg and up).
  const panelAction =
    selected == null ? trendLink("mt-3") : source === "map" ? trendLink("mt-3 hidden lg:inline-flex") : null
  const summary =
    selected == null ? null : (
      <SelectedProvinceSummary
        provinceName={selected.name}
        price={selectedPrice}
        average={snapshot.nationalAvg}
        unit={snapshot.commodity.unit}
        date={snapshot.date}
        action={trendLink("")}
      />
    )
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(23rem,35%)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeader title={`Peta harga ${snapshot.commodity.name.toLowerCase()}`} />
          <SnapshotCoverage
            compact
            pricedCount={snapshot.pricedCount}
            total={snapshot.rows.length}
            date={snapshot.date}
          />
        </div>
        <MapView
          snapshotKey={snapshotKey}
          prices={snapshot.rows}
          average={snapshot.nationalAvg}
          selectedCode={selectedCode}
          onSelect={select("map")}
          readout={source === "map" ? summary : null}
        />
        <ProvincePanel
          action={panelAction}
          commodityId={snapshot.commodity.id}
          commodityName={snapshot.commodity.name}
          provinceName={selected?.name ?? null}
          price={selectedPrice}
          average={snapshot.nationalAvg}
          min={min}
          max={max}
          unit={snapshot.commodity.unit}
          date={snapshot.date}
          change={change}
          settleKey={settle.animate ? settle.key : null}
          onNational={() => onSelect(null)}
        />
      </div>
      <PriceTable
        initialSort="price-asc"
        commodityName={snapshot.commodity.name}
        date={snapshot.date}
        rows={snapshot.rows.map((r) => ({
          ...r,
          name: provinces.find((p) => p.code === r.regionCode)?.name ?? r.regionCode,
        }))}
        unit={snapshot.commodity.unit}
        average={snapshot.nationalAvg}
        selectedCode={selectedCode}
        onSelect={select("table")}
        selectedDetail={source === "map" ? null : summary}
      />
    </div>
  )
}
