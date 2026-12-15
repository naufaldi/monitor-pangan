import { FieldSelect, Panel, PriceAmount, StatusMessage, eyebrowClass } from "@monitor-pangan/ui"
import { COMMODITIES } from "#/data/catalog.ts"
import {
  MEDIAN_CAPTION,
  floorCopy,
  medianRangeCopy,
  medianStatsCopy,
  outletLabel,
  type Outlet,
  type PublicReport,
} from "#/data/laporan.ts"
import { loadProvinces } from "#/data/geo.ts"
import { placeByCode } from "#/data/places.ts"
import { formatRupiah } from "#/lib/format.ts"
import { provinceRollup } from "#/lib/laporan.ts"

type LaporanProvinceProps = {
  rows: readonly PublicReport[]
  commodityId: string | null
  provinceCode: string | null
  onProvince: (code: string) => void
}

const provinces = loadProvinces()

/** Per-outlet median of city medians. Pasar and ritel are never combined. */
export function LaporanProvince({ rows, commodityId, provinceCode, onProvince }: LaporanProvinceProps) {
  return (
    <Panel title="Per provinsi" description="Pasar dan ritel dihitung terpisah.">
      <div className="flex flex-col gap-4 p-4">
        <FieldSelect label="Provinsi" value={provinceCode ?? ""} onChange={(event) => onProvince(event.target.value)}>
          <option value="">Pilih provinsi</option>
          {provinces.map((province) => (
            <option key={province.code} value={province.code}>
              {province.name}
            </option>
          ))}
        </FieldSelect>
        {provinceCode == null ? null : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-1">
            <OutletRollup rows={rows} provinceCode={provinceCode} commodityId={commodityId} outlet="pasar" />
            <OutletRollup rows={rows} provinceCode={provinceCode} commodityId={commodityId} outlet="ritel" />
          </div>
        )}
      </div>
    </Panel>
  )
}

function OutletRollup({
  rows,
  provinceCode,
  commodityId,
  outlet,
}: {
  rows: readonly PublicReport[]
  provinceCode: string
  commodityId: string | null
  outlet: Outlet
}) {
  const rollup = provinceRollup(rows, provinceCode, commodityId, outlet, (code) => placeByCode(code)?.name ?? code)
  const unit = COMMODITIES.find((item) => item.id === commodityId)?.unit ?? "kg"
  return (
    <section className="flex min-w-0 flex-col items-start gap-2">
      <h3 className={eyebrowClass}>{outletLabel(outlet)}</h3>
      {rollup.kind === "counts" ? <CityList cities={rollup.cities} /> : null}
      {rollup.kind === "floor" ? (
        <>
          <p className="text-sm">{floorCopy(rollup.cityCount, rollup.reportCount)}</p>
          <CityList cities={rollup.cities} />
        </>
      ) : null}
      {rollup.kind === "median" ? (
        <>
          <PriceAmount amount={formatRupiah(rollup.median)} unit={unit} size="compact" />
          <p className="text-sm">{medianStatsCopy(rollup.cityCount, rollup.reportCount)}</p>
          <p className="text-sm">
            {medianRangeCopy(
              rollup.low.name,
              formatRupiah(rollup.low.median),
              rollup.high.name,
              formatRupiah(rollup.high.median),
            )}
          </p>
          <p className="text-xs text-slate">{MEDIAN_CAPTION}</p>
          <CityList cities={rollup.cities} />
        </>
      ) : null}
    </section>
  )
}

function CityList({ cities }: { cities: readonly { placeCode: string; name: string; count: number }[] }) {
  if (cities.length === 0) return <StatusMessage tone="empty" title="Belum ada kota." bare className="px-0 py-0" />
  return (
    <ul className="w-full text-sm">
      {cities.map((city) => (
        <li key={city.placeCode} className="flex justify-between gap-3">
          <span className="min-w-0 wrap-anywhere">{city.name}</span>
          <span className="shrink-0 tabular-nums text-slate">{city.count} laporan</span>
        </li>
      ))}
    </ul>
  )
}
