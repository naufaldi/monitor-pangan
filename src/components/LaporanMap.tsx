import { useMemo, useState } from "react"
import { GeoJSON, MapContainer, Marker, TileLayer } from "react-leaflet"
import { divIcon } from "leaflet"
import "leaflet/dist/leaflet.css"
import { Button, Card, PriceAmount, StatusMessage, cardClass, color } from "@monitor-pangan/ui"
import { COMMODITIES } from "#/data/catalog.ts"
import { provinceFeatures } from "#/data/geo.ts"
import { CITY_MEDIAN_CAPTION, DITINJAU_COPY, PIN_COMMODITY_EMPTY, type PublicReport } from "#/data/laporan.ts"
import { ReportRows } from "#/components/LaporanList.tsx"
import { placeByCode } from "#/data/places.ts"
import { formatRupiah } from "#/lib/format.ts"
import { cityMedian, pins, provinceOutline } from "#/lib/laporan.ts"

type LaporanMapProps = {
  rows: readonly PublicReport[]
  outlet: PublicReport["outlet"]
  commodityId: string | null
  onProvince: (code: string) => void
}

/** Neutral pins for reviewed reports. Province shapes stay unfilled. */
export function LaporanMap({ rows, outlet, commodityId, onProvince }: LaporanMapProps) {
  const [selected, setSelected] = useState<string | null>(null)
  const markers = useMemo(() => pins(rows, outlet, commodityId), [rows, outlet, commodityId])
  const selectedRows = rows.filter(
    (row) =>
      row.placeCode === selected && row.outlet === outlet && (commodityId == null || row.commodityId === commodityId),
  )
  const median = selected != null && commodityId != null ? cityMedian(rows, selected, commodityId, outlet) : null
  const place = selected == null ? null : placeByCode(selected)

  return (
    <div className="flex flex-col gap-3">
      <div className={cardClass("none", "overflow-hidden")}>
        <MapContainer center={[-2.6, 118]} zoom={5} scrollWheelZoom={false} className="z-0 h-[420px] w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <GeoJSON
            data={provinceFeatures() as never}
            style={() => ({
              color: color.ink,
              weight: provinceOutline.weight,
              fillOpacity: provinceOutline.fillOpacity,
              fillColor: color.ink,
            })}
          />
          {markers.map((marker) => {
            const at = placeByCode(marker.placeCode)
            if (at == null) return null
            const size = 14 + Math.min(marker.count, 8) * 2
            return (
              <Marker
                key={marker.placeCode}
                title={at.name}
                alt={at.name}
                position={[at.latitude, at.longitude]}
                icon={divIcon({
                  className: "laporan-pin-wrap",
                  iconSize: [size, size],
                  iconAnchor: [size / 2, size / 2],
                  html: `<span class="laporan-pin" style="width:${size}px;height:${size}px"></span>`,
                })}
                eventHandlers={{ click: () => setSelected(marker.placeCode) }}
              />
            )
          })}
        </MapContainer>
      </div>
      {selected != null && place != null ? (
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-2 border-b border-hairline px-4 py-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 className="min-w-0 text-lg font-bold wrap-anywhere">{place.name}</h3>
              <Button type="button" onClick={() => onProvince(place.provinceCode)}>
                Lihat provinsi
              </Button>
            </div>
            {median != null && commodityId != null ? (
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <PriceAmount
                  amount={formatRupiah(median.median)}
                  unit={COMMODITIES.find((item) => item.id === commodityId)?.unit ?? "kg"}
                  size="compact"
                />
                <span>
                  dari {median.count} laporan. {CITY_MEDIAN_CAPTION}
                </span>
              </p>
            ) : null}
            {selectedRows.length > 0 ? <p className="text-xs text-slate">{DITINJAU_COPY}</p> : null}
            {commodityId != null && selectedRows.length === 0 ? (
              <StatusMessage tone="empty" title={PIN_COMMODITY_EMPTY} bare className="px-0 py-0" />
            ) : null}
          </div>
          <ReportRows rows={selectedRows} />
        </Card>
      ) : null}
    </div>
  )
}
