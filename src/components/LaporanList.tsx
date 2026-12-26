import { Badge, Button, CommodityArt, Panel, PriceAmount, hasCommodityArt } from "@monitor-pangan/ui"
import { COMMODITIES } from "#/data/catalog.ts"
import { DITINJAU_COPY, PHOTO_UNAVAILABLE_COPY, evidenceLabel, outletLabel, type PublicReport } from "#/data/laporan.ts"
import { loadProvinces } from "#/data/geo.ts"
import { placeByCode } from "#/data/places.ts"
import { formatDateShort, formatRupiah } from "#/lib/format.ts"
import { photoPresentation } from "#/lib/laporan.ts"

type LaporanListProps = {
  rows: readonly PublicReport[]
  canLoadOlder: boolean
  onLoadOlder: () => void
}

const provinces = new Map(loadProvinces().map((province) => [province.code, province.name]))

/** Text list of reviewed citizen reports. This is the alternative to the map. */
export function LaporanList({ rows, canLoadOlder, onLoadOlder }: LaporanListProps) {
  return (
    <Panel title="Laporan yang ditinjau" description={<span id="ditinjau-arti">{DITINJAU_COPY}</span>}>
      <ReportRows rows={rows} />
      {canLoadOlder ? (
        <div className="border-t border-hairline px-4 py-3">
          <Button type="button" onClick={onLoadOlder}>
            Muat laporan lebih lama
          </Button>
        </div>
      ) : null}
    </Panel>
  )
}

/** Reviewed reports as one divided list. Shared by the list and the selected pin. */
export function ReportRows({ rows }: { rows: readonly PublicReport[] }) {
  return (
    <ul className="divide-y divide-hairline">
      {rows.map((row) => (
        <li key={row.id}>
          <ReportRow row={row} />
        </li>
      ))}
    </ul>
  )
}

export function ReportRow({ row }: { row: PublicReport }) {
  const commodity = COMMODITIES.find((item) => item.id === row.commodityId)
  const place = placeByCode(row.placeCode)
  const province = provinces.get(row.placeCode.slice(0, 2)) ?? row.placeCode.slice(0, 2)
  const unit = commodity?.unit ?? "kg"
  const presentation = photoPresentation(row)
  return (
    <article className="flex gap-3 px-4 py-3">
      <PhotoSlot presentation={presentation} id={row.id} commodityId={row.commodityId} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 font-bold wrap-anywhere">
            {commodity?.name ?? row.commodityId}
            <Badge tone="neutral" aria-describedby="ditinjau-arti">
              Ditinjau
            </Badge>
          </p>
          <PriceAmount amount={formatRupiah(row.price)} unit={unit} size="compact" />
        </div>
        <p className="text-sm wrap-anywhere">
          {outletLabel(row.outlet)} · {place?.name ?? row.placeCode} · {province}
        </p>
        <p className="tabular-nums text-xs text-slate wrap-anywhere">
          {formatDateShort(row.seenOn)} · {row.alias ?? "Anonim"} · {evidenceLabel(row.evidence)}
          {presentation === "unavailable" ? ` · ${PHOTO_UNAVAILABLE_COPY}` : null}
        </p>
      </div>
    </article>
  )
}

function PhotoSlot({
  presentation,
  id,
  commodityId,
}: {
  presentation: ReturnType<typeof photoPresentation>
  id: string
  commodityId: string
}) {
  switch (presentation) {
    case "image":
      return (
        <img
          src={`/foto/${id}`}
          alt=""
          loading="lazy"
          width={64}
          height={64}
          className="h-16 w-16 shrink-0 rounded-md object-cover"
        />
      )
    case "unavailable":
    case "label":
      return hasCommodityArt(commodityId) ? (
        <div aria-hidden="true" className="w-16 shrink-0 self-start pt-1">
          <CommodityArt commodityId={commodityId} />
        </div>
      ) : null
    default: {
      const _exhaustive: never = presentation
      return _exhaustive
    }
  }
}
