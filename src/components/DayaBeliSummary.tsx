import {
  Badge,
  CommodityArt,
  PriceAmount,
  Stat,
  StatList,
  StatusMessage,
  cardClass,
  eyebrowClass,
  hasCommodityArt,
} from "@monitor-pangan/ui"

import { tierChipClass, tierLabel } from "#/components/daya-beli-tier.ts"
import type { PriceUnit } from "#/data/catalog.ts"
import { affordabilityTier, type AffordabilityRow } from "#/lib/daya-beli.ts"
import { formatDateShort, formatPrice, formatRupiah } from "#/lib/format.ts"

type DayaBeliSummaryProps = {
  commodityId: string
  commodityName: string
  unit: PriceUnit
  priceDate: string
  wageYear: number
  ranked: number
  total: number
  highest: AffordabilityRow | null
  lowest: AffordabilityRow | null
  stalePriceYear: number | null
}

/** Headline purchasing-power figure for the top formal-worker province. */
export function DayaBeliSummary({
  commodityId,
  commodityName,
  unit,
  priceDate,
  wageYear,
  ranked,
  total,
  highest,
  lowest,
  stalePriceYear,
}: DayaBeliSummaryProps) {
  const showLow = lowest != null && highest != null && lowest.regionCode !== highest.regionCode && lowest.amount != null
  const highTier = affordabilityTier(highest?.rank ?? null, ranked)
  const lowTier = affordabilityTier(lowest?.rank ?? null, ranked)

  return (
    <section aria-label="Ringkasan daya beli" className={cardClass("none", "overflow-hidden", "board")}>
      {stalePriceYear != null ? (
        <p className="border-b border-hairline bg-ember-soft px-5 py-3 text-sm font-semibold text-ember">
          UMP {wageYear} dipadukan dengan harga {stalePriceYear} — perbandingan antar-tahun, bukan daya beli bulan
          berjalan.
        </p>
      ) : null}

      {highest == null || highest.amount == null ? (
        <div className="flex flex-col gap-1 p-5">
          <p className="text-sm text-slate">
            {commodityName} · {formatDateShort(priceDate)}
          </p>
          <StatusMessage tone="empty" title="Data tidak tersedia" bare className="px-0 py-0">
            Belum ada harga rata-rata provinsi untuk komoditas ini, jadi daya beli pekerja formal tidak dihitung.
          </StatusMessage>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:gap-6 sm:p-5">
            {hasCommodityArt(commodityId) ? (
              <div aria-hidden="true" className="w-24 shrink-0 sm:w-1/4 sm:max-w-36 sm:self-center">
                <CommodityArt commodityId={commodityId} className="w-full" />
              </div>
            ) : null}
            <div className="min-w-0">
              <p className={eyebrowClass}>Daya beli tertinggi · pekerja formal · {formatDateShort(priceDate)}</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-leaf-deep">
                <PriceAmount amount={String(highest.amount)} size="hero" />
                <span className="text-xl font-semibold text-slate">{unit}</span>
                <span className="text-base font-semibold text-ink">{commodityName.toLowerCase()} per bulan</span>
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold text-ink">{highest.name}</span>
                {highest.rank != null ? (
                  <Badge tone="neutral" className={tierChipClass(highTier)} title={tierLabel(highTier)}>
                    <span className="sr-only">{tierLabel(highTier)} </span>#{highest.rank}
                  </Badge>
                ) : null}
              </p>
              {highest.wageRpPerBulan != null && highest.price != null ? (
                <p className="mt-1 tabular-nums text-sm text-slate">
                  UMP {formatRupiah(highest.wageRpPerBulan)}/bulan ÷ {formatPrice(highest.price, unit)}
                </p>
              ) : null}
              <p className="mt-3 text-sm font-semibold text-ink">
                Ilustrasi daya beli pekerja formal — bukan pengukuran upah harian.
              </p>
              <p className="mt-1 text-xs text-slate">Hijau = daya beli lebih kuat, merah = lebih lemah.</p>
            </div>
          </div>
          <StatList columns={3} className="border-t border-dashed border-hairline px-4 py-4 sm:px-5">
            {showLow ? (
              <Stat
                label="Terendah"
                accent="ember"
                value={
                  <>
                    {lowest.amount} {unit}
                  </>
                }
                hint={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{lowest.name}</span>
                    <Badge tone="neutral" className={tierChipClass(lowTier)} title={tierLabel(lowTier)}>
                      <span className="sr-only">{tierLabel(lowTier)} </span>#{lowest.rank}
                    </Badge>
                  </span>
                }
              />
            ) : null}
            <Stat
              label="Provinsi berdata"
              value={
                <>
                  {ranked} dari {total}
                </>
              }
            />
            <Stat label="Acuan upah" value={`UMP ${wageYear}`} hint="pekerja formal" />
          </StatList>
        </>
      )}
    </section>
  )
}
