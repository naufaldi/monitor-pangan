import type { ReactNode } from "react"
import { Delta, PriceAmount, SectionHeader, StatusMessage, cardClass } from "@monitor-pangan/ui"
import type { BasketEstimate, BasketTotal } from "#/lib/basket.ts"
import { formatDateLong, formatPct, formatPrice, formatRupiah, trendDirection } from "#/lib/format.ts"

function totalCopy(total: BasketTotal) {
  switch (total.status) {
    case "complete":
      return formatRupiah(total.total)
    case "empty":
      return "Isi jumlah terlebih dahulu"
    case "invalid":
      return "Perbaiki jumlah"
    case "incomplete":
      return "Belum lengkap"
  }
}

export function formatQuantity(hundredths: number) {
  return (hundredths / 100).toLocaleString("id-ID", { maximumFractionDigits: 2 })
}

type BasketSummaryProps = {
  estimate: BasketEstimate
  date: string
  comparisonDate: string | null
  place?: string
  actions?: ReactNode
}

/** Receipt for the user's own basket: selected lines, then the total and its comparison. */
export function BasketSummary({ estimate, date, comparisonDate, place, actions }: BasketSummaryProps) {
  const selected = estimate.lines.filter((line) => line.quantity.valid && line.quantity.hundredths > 0)
  const dateText = date ? formatDateLong(date) : "Tanggal belum tersedia"
  return (
    <section
      aria-label="Struk estimasi"
      className={cardClass("none", "flex min-w-0 flex-col gap-3 px-4 py-5 sm:px-6", "board")}
    >
      <SectionHeader title="Struk estimasi" description={place == null ? dateText : `${place} · ${dateText}`} />
      {selected.length === 0 ? (
        <p className="text-sm text-slate">Belum ada bahan di daftar. Isi jumlah pada bahan yang ingin dibeli.</p>
      ) : (
        <ul aria-label="Bahan dipilih" className="divide-y divide-dashed divide-hairline">
          {selected.map((line) =>
            line.quantity.valid ? (
              <li key={line.commodity.id} className="flex items-baseline justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="font-semibold wrap-anywhere">{line.commodity.name}</p>
                  <p className="tabular-nums text-xs text-slate">
                    {formatQuantity(line.quantity.hundredths)} {line.commodity.unit} ×{" "}
                    {line.price == null ? "harga belum tersedia" : formatPrice(line.price, line.commodity.unit)}
                  </p>
                </div>
                <span className="shrink-0 tabular-nums font-semibold">
                  {line.cost == null ? "Belum tersedia" : formatRupiah(line.cost)}
                </span>
              </li>
            ) : null,
          )}
        </ul>
      )}
      <div aria-live="polite" className="flex flex-col gap-3">
        <dl className="flex flex-col gap-2 border-t-2 border-ink pt-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt className="text-base font-bold">Estimasi keranjang</dt>
            <dd className="text-right">
              {estimate.current.status === "complete" ? (
                <PriceAmount amount={totalCopy(estimate.current)} />
              ) : (
                <span className="font-bold">{totalCopy(estimate.current)}</span>
              )}
            </dd>
            <dd className="tabular-nums basis-full text-xs text-slate">
              {estimate.selectedCount} komoditas dipilih · {dateText}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt>Estimasi pembanding{comparisonDate == null ? "" : ` · ${formatDateLong(comparisonDate)}`}</dt>
            <dd className="tabular-nums font-semibold">
              {comparisonDate == null ? "Tidak tersedia" : totalCopy(estimate.previous)}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt>Perubahan biaya</dt>
            <dd className="tabular-nums font-semibold">
              {estimate.changeRp == null || estimate.changePct == null ? (
                "Belum dapat dibandingkan"
              ) : (
                <Delta direction={trendDirection(estimate.changePct)}>
                  {formatRupiah(estimate.changeRp, true)} ({formatPct(estimate.changePct)})
                </Delta>
              )}
            </dd>
            <dd className="basis-full text-xs text-slate">
              {comparisonDate == null
                ? "Belum ada tanggal pembanding."
                : "Provinsi dan jumlah yang sama pada kedua tanggal."}
            </dd>
          </div>
        </dl>
        {estimate.current.status === "incomplete" ||
        (comparisonDate != null && estimate.previous.status === "incomplete") ? (
          <StatusMessage bare className="px-0 py-0" tone="empty" title="Sebagian harga keranjang belum tersedia">
            Total untuk tanggal yang belum lengkap tidak ditampilkan. Harga kosong tidak dianggap nol dan tidak diganti
            harga nasional.
          </StatusMessage>
        ) : null}
        {estimate.current.status === "invalid" ? (
          <StatusMessage bare className="px-0 py-0" tone="error" title="Perbaiki jumlah yang ditandai">
            Total dan penyimpanan menunggu seluruh jumlah valid.
          </StatusMessage>
        ) : null}
      </div>
      {actions}
    </section>
  )
}
