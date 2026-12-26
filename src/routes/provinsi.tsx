import { useCallback, useMemo, useState } from "react"
import { createFileRoute, Link } from "@tanstack/react-router"
import {
  Button,
  Card,
  FieldSelect,
  PageHeader,
  PageShell,
  Stat,
  StatList,
  StatusMessage,
  StickyToolbar,
  buttonClass,
} from "@monitor-pangan/ui"
import { DatePicker } from "#/components/DatePicker.tsx"
import { ProvinceComparison } from "#/components/ProvinceComparison.tsx"
import { usePriceRequest } from "#/data/price-request.ts"
import { latestLiveDate, liveSurveyDates, provider } from "#/data/snapshot-provider.ts"
import { usePageSourceNote, useVintage } from "#/data/vintage.tsx"
import { parseOverviewSearch } from "#/lib/commodity-search.ts"
import { formatDateLong, formatDateShort } from "#/lib/format.ts"
import { cachedOverview, loadProvinceOverview, overviewReader, provinceOverviewRows } from "#/lib/province-overview.ts"
import { seoLinks, seoMeta, seoScripts } from "#/seo.ts"

export const Route = createFileRoute("/provinsi")({
  ssr: false,
  head: () => ({ meta: seoMeta("provinsi"), links: seoLinks("provinsi"), scripts: seoScripts("provinsi") }),
  validateSearch: (search: Record<string, unknown>) => parseOverviewSearch(search),
  component: ProvincePage,
})

function ProvincePage() {
  const rev = useVintage()
  const search = parseOverviewSearch(Route.useSearch())
  const navigate = Route.useNavigate()
  const dates = useMemo(() => liveSurveyDates(), [rev])
  const provinces = useMemo(() => provider.provinces(), [])
  // Survey-date selection is local to this overview. Home alone owns tanggal in URLs.
  const [pinnedDate, setPinnedDate] = useState<string | null>(null)
  const date = pinnedDate != null && dates.includes(pinnedDate) ? pinnedDate : latestLiveDate()
  const previousDate = dates[dates.indexOf(date) - 1] ?? null
  const sourceNote = usePageSourceNote(date)
  const initial = useMemo(() => cachedOverview(date, previousDate, overviewReader), [date, previousDate, rev])
  const cached = initial.entries.every(
    (entry) => entry.current.status === "ready" && (entry.previous == null || entry.previous.status === "ready"),
  )
    ? initial
    : null
  const load = useCallback(() => loadProvinceOverview(date, previousDate, overviewReader), [date, previousDate, rev])
  const { request, retry } = usePriceRequest(`overview:${date}:${previousDate ?? ""}:${rev}`, cached, load)
  const overview = request.status === "ready" ? request.data : initial
  const rows = provinceOverviewRows(overview, search.provinsi)
  const province = provinces.find((item) => item.code === search.provinsi)
  const pricedCount = rows.filter((row) => row.price != null).length
  const failedCount = rows.filter((row) => row.current.status === "error" || row.previous?.status === "error").length
  const loading = request.status === "loading"

  return (
    <PageShell>
      <PageHeader
        title={`Harga pangan ${province?.name ?? search.provinsi}`}
        description="Rata-rata survei provinsi dari PIHPS. Harga tiap toko dapat berbeda."
      />
      <StickyToolbar>
        <FieldSelect
          label="Provinsi"
          value={search.provinsi}
          wrapperClassName="min-w-48 flex-1"
          onChange={(event) => {
            void navigate({ search: (previous) => ({ ...previous, provinsi: event.target.value }) })
          }}
        >
          {provinces.map((item) => (
            <option key={item.code} value={item.code}>
              {item.name}
            </option>
          ))}
        </FieldSelect>
        <DatePicker dates={dates} value={date} onChange={setPinnedDate} />
      </StickyToolbar>

      <Card padding="md">
        <StatList columns={3}>
          <Stat
            label="Tanggal survei seluruh komoditas"
            value={formatDateLong(date)}
            hint="Satu tanggal yang sama; harga kosong tetap kosong."
          />
          <Stat
            label="Cakupan provinsi ini"
            value={`${pricedCount} dari ${rows.length} komoditas`}
            hint={loading ? "Sebagian harga masih dimuat." : "Harga yang tersedia pada tanggal dipilih."}
          />
          <Stat
            label="Pembanding perubahan"
            value={
              previousDate == null ? "Belum tersedia" : `${formatDateShort(previousDate)} → ${formatDateShort(date)}`
            }
            hint="Hanya dihitung jika kedua tanggal memiliki harga provinsi."
          />
        </StatList>
      </Card>

      {loading ? (
        <StatusMessage tone="loading" title="Memuat harga yang belum tersedia…">
          Harga yang sudah dimuat tetap ditampilkan. Seluruh baris memakai {formatDateLong(date)}.
        </StatusMessage>
      ) : null}
      {request.status === "error" || failedCount > 0 ? (
        <StatusMessage
          tone="error"
          title="Sebagian harga gagal dimuat"
          action={<Button onClick={retry}>Coba lagi</Button>}
        >
          {failedCount > 0 ? `${failedCount} komoditas memiliki permintaan yang gagal.` : "Permintaan harga gagal."}{" "}
          Harga lain tetap dapat dibaca. Coba lagi untuk memuat sel yang belum tersedia.
        </StatusMessage>
      ) : null}
      {!loading && pricedCount === 0 && failedCount === 0 ? (
        <StatusMessage tone="empty" title="Tidak ada harga provinsi untuk tanggal ini">
          Provinsi ini tidak disurvei PIHPS, atau sumbernya kosong. Harga nasional tidak menggantikan harga provinsi.
        </StatusMessage>
      ) : null}

      <ProvinceComparison
        rows={rows}
        provinceName={province?.name ?? search.provinsi}
        date={date}
        previousDate={previousDate}
        actions={(row) => (
          <>
            <Link
              to="/"
              search={{ komoditas: row.commodity.id, provinsi: search.provinsi, tanggal: date }}
              className={buttonClass("rect")}
              aria-label={`Peta ${row.commodity.name}`}
            >
              Peta
            </Link>
            <Link
              to="/tren"
              search={{ komoditas: row.commodity.id, provinsi: search.provinsi }}
              className={buttonClass("rect")}
              aria-label={`Grafik ${row.commodity.name}`}
            >
              Grafik
            </Link>
          </>
        )}
      />
      <footer className="pb-6 text-xs text-slate">
        {sourceNote} Perubahan membandingkan dua tanggal survei yang disebutkan, bukan perubahan harga toko.
      </footer>
    </PageShell>
  )
}
