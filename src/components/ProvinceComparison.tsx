import type { ReactNode } from "react"
import {
  CommodityArt,
  Comparison,
  Delta,
  PriceAmount,
  cardClass,
  hasCommodityArt,
  tableClass,
  tdClass,
  thClass,
} from "@monitor-pangan/ui"
import { SnapshotCoverage } from "#/components/PriceFreshness.tsx"
import { formatDateLong, formatDateShort, formatPct, formatPrice, formatRupiah, trendDirection } from "#/lib/format.ts"
import { nationalComparison, nationalComparisonText } from "#/lib/national-comparison.ts"
import type { provinceOverviewRows } from "#/lib/province-overview.ts"

export type ProvinceComparisonRow = ReturnType<typeof provinceOverviewRows>[number]

type ProvinceComparisonProps = {
  rows: ProvinceComparisonRow[]
  provinceName: string
  date: string
  previousDate: string | null
  /** Route-owned links for one commodity in this province. */
  actions: (row: ProvinceComparisonRow) => ReactNode
}

function missingPrice(row: ProvinceComparisonRow): string {
  return row.current.status === "loading"
    ? "Memuat…"
    : row.current.status === "error"
      ? "Gagal dimuat"
      : "Tidak ada data"
}

function CommodityName({ row }: { row: ProvinceComparisonRow }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {hasCommodityArt(row.commodity.id) ? <CommodityArt commodityId={row.commodity.id} className="w-14" /> : null}
      <div className="min-w-0">
        <p className="font-semibold text-ink">{row.commodity.name}</p>
        {row.current.status === "ready" ? (
          <SnapshotCoverage
            compact
            pricedCount={row.current.snapshot.pricedCount}
            total={row.current.snapshot.rows.length}
            date={row.current.snapshot.date}
          />
        ) : null}
      </div>
    </div>
  )
}

function ProvincePrice({ row }: { row: ProvinceComparisonRow }) {
  if (row.price != null)
    return <PriceAmount size="compact" amount={formatRupiah(row.price)} unit={row.commodity.unit} />
  return (
    <span className="text-sm text-ink">
      {missingPrice(row)} <span className="text-slate">· harga per {row.commodity.unit}</span>
    </span>
  )
}

function NationalComparison({ row }: { row: ProvinceComparisonRow }) {
  const comparison = nationalComparison(row.price, row.national)
  return (
    <>
      {comparison == null ? (
        <span className="text-slate">
          {row.price == null ? "Belum ada harga provinsi" : "Rata-rata nasional belum tersedia"}
        </span>
      ) : (
        <Comparison relation={comparison.relation}>
          {nationalComparisonText(comparison, row.commodity.unit)} ({formatPct(comparison.pct)})
        </Comparison>
      )}
      {row.national != null ? (
        <p className="text-xs text-slate">Nasional {formatPrice(row.national, row.commodity.unit)}</p>
      ) : null}
    </>
  )
}

function PriceChange({ row }: { row: ProvinceComparisonRow }) {
  if (row.changePct == null || row.previousPrice == null) {
    return (
      <span className="text-slate">
        {row.previous?.status === "loading"
          ? "Memuat pembanding…"
          : row.previous?.status === "error"
            ? "Pembanding gagal dimuat"
            : "Observasi belum cukup"}
      </span>
    )
  }
  return (
    <>
      <Delta direction={trendDirection(row.changePct)}>{formatPct(row.changePct)}</Delta>
      <p className="text-xs text-slate">Dari {formatPrice(row.previousPrice, row.commodity.unit)}</p>
    </>
  )
}

/** Ten commodities for one province on one survey date: price, national comparison, change and links. */
export function ProvinceComparison({ rows, provinceName, date, previousDate, actions }: ProvinceComparisonProps) {
  const changeLabel =
    previousDate == null
      ? "Perubahan belum tersedia"
      : `Perubahan ${formatDateShort(previousDate)} → ${formatDateShort(date)}`
  return (
    <section aria-labelledby="province-comparison-title" className={cardClass("none", "overflow-hidden", "board")}>
      <div className="border-b border-dashed border-hairline px-4 py-3">
        <h3 id="province-comparison-title" className="font-semibold text-ink">
          Sepuluh komoditas · {provinceName}
        </h3>
        <p className="text-sm text-slate">{formatDateLong(date)}. Perbandingan nasional memakai tanggal yang sama.</p>
      </div>

      <ul className="md:hidden">
        {rows.map((row) => (
          <li key={row.commodity.id} className="grid gap-3 border-b border-hairline px-4 py-4 last:border-b-0">
            <CommodityName row={row} />
            <div className="text-right">
              <ProvincePrice row={row} />
            </div>
            <dl className="grid gap-2 text-sm">
              <div className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-3">
                <dt className="text-xs text-slate">Dibanding nasional</dt>
                <dd className="text-right">
                  <NationalComparison row={row} />
                </dd>
              </div>
              <div className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-3">
                <dt className="text-xs text-slate">
                  {previousDate == null ? "Perubahan" : `Perubahan sejak ${formatDateShort(previousDate)}`}
                </dt>
                <dd className="text-right tabular-nums">
                  <PriceChange row={row} />
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap justify-end gap-2">{actions(row)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto md:block">
        <table className={tableClass}>
          <caption className="sr-only">
            Sepuluh komoditas · {provinceName} · {formatDateLong(date)}. Perbandingan nasional memakai tanggal yang
            sama.
          </caption>
          <thead>
            <tr>
              <th className={thClass("start")}>Komoditas</th>
              <th className={thClass("end")}>Harga provinsi</th>
              <th className={thClass("end")}>Dibanding nasional</th>
              <th className={thClass("end")}>{changeLabel}</th>
              <th className={thClass("start")}>Jelajahi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.commodity.id}>
                <td className={tdClass("start", "min-w-52")}>
                  <CommodityName row={row} />
                </td>
                <td className={tdClass("end")}>
                  <ProvincePrice row={row} />
                </td>
                <td className={tdClass("end", "max-w-64 whitespace-normal")}>
                  <NationalComparison row={row} />
                </td>
                <td className={tdClass("end")}>
                  <PriceChange row={row} />
                </td>
                <td className={tdClass("start")}>
                  <div className="flex gap-2">{actions(row)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
