import { useCallback } from "react"
import { Effect } from "effect"
import { Button, Delta, Panel, PriceAmount, StatusMessage, type Direction } from "@monitor-pangan/ui"
import { PriceFetchError } from "#/data/api-client.ts"
import { usePriceRequest } from "#/data/price-request.ts"
import { fetchSp2kpNational } from "#/data/sp2kp-client.ts"
import type { Sp2kpNational } from "#/data/sp2kp-schema.ts"
import { useToday } from "#/data/vintage.tsx"
import { formatDateLong, formatDateShort, formatRupiah } from "#/lib/format.ts"

type NationalHntSectionProps = {
  status: "loading" | "error" | "ready"
  national?: Sp2kpNational
  /** Civil today in Asia/Jakarta, or null until the clock resolves. */
  today: string | null
  onRetry: () => void
}

/** The sign of the difference between two published observations of the same statistic. */
function differenceDirection(latest: number, previous: number): Direction {
  return latest > previous ? "up" : latest < previous ? "down" : "flat"
}

/** The survey date always qualifies the number; an older date says so in words. */
function surveyLine(date: string, today: string | null): string {
  const line = `Survei ${formatDateLong(date)}`
  return today != null && date < today ? `${line} · bukan harga hari ini` : line
}

/**
 * Satu Data Kemendag terms require "Sumber: Portal Satu Data Kementerian Perdagangan
 * (satudata.kemendag.go.id) – [Tahun], diolah kembali oleh …" on reused SP2KP prices. The year is
 * the newest survey year shown, or the civil year today while no observation is shown.
 */
export function attributionLine(national: Sp2kpNational | undefined, today: string | null): string {
  const newest = national?.series.reduce<string | null>(
    (latest, series) => series.latest != null && (latest == null || series.latest.date > latest) ? series.latest.date : latest,
    null,
  )
  const year = (newest ?? today)?.slice(0, 4)
  const portal = "Sumber: Portal Satu Data Kementerian Perdagangan (satudata.kemendag.go.id)"
  return `${year == null ? portal : `${portal} – ${year}`}, diolah kembali oleh Monitor Pangan.`
}

/**
 * National HNT for the SP2KP variants in `SP2KP_COMMODITIES`. It is a separate statistic from the PIHPS
 * provincial map above, so it has its own panel, its own survey dates and its own source.
 */
export function NationalHntSection({ status, national, today, onRetry }: NationalHntSectionProps) {
  return (
    <Panel
      aria-label="Harga nasional HNT"
      title="Harga nasional HNT"
      description="Terigu, kedelai impor, ikan kembung, tahu dan tempe · SP2KP Kemendag · Rp/kg"
    >
      {status === "loading" ? (
        <StatusMessage tone="loading" title="Memuat harga HNT…" bare>
          Mengambil harga nasional dari SP2KP Kemendag.
        </StatusMessage>
      ) : status === "error" ? (
        <StatusMessage tone="error" title="Harga HNT gagal dimuat" bare action={<Button onClick={onRetry}>Coba lagi</Button>}>
          Periksa koneksi lalu coba lagi.
        </StatusMessage>
      ) : (
        <ul className="divide-y divide-hairline">
          {national?.series.map((series) => (
            <li key={series.commodityId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{series.name}</p>
                <p className="text-xs text-slate">
                  {series.latest == null ? "Belum ada observasi HNT." : surveyLine(series.latest.date, today)}
                </p>
              </div>
              {series.latest == null ? null : (
                <div className="flex flex-col items-end">
                  <PriceAmount amount={formatRupiah(series.latest.price)} unit={series.unit} size="compact" />
                  {series.previous == null ? (
                    <span className="text-xs text-slate">Tanpa pembanding</span>
                  ) : (
                    <Delta direction={differenceDirection(series.latest.price, series.previous.price)} className="text-xs">
                      {`${formatRupiah(series.latest.price - series.previous.price, true)} dari ${formatDateShort(series.previous.date)}`}
                    </Delta>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-hairline px-4 py-3 text-xs text-slate">
        HNT (Harga Nasional Tertimbang) adalah rata-rata tertimbang harga provinsi dari SP2KP Kemendag. Ini bukan harga yang berlaku di setiap daerah, bukan angka PIHPS, dan tanggal surveinya terpisah dari tanggal PIHPS di atas.
        <span className="mt-1 block">{attributionLine(national, today)}</span>
      </p>
    </Panel>
  )
}

/** Reads the national HNT endpoint on its own request. It never waits for, or feeds, the PIHPS snapshot. */
export function NationalHntPanel() {
  const today = useToday()
  const load = useCallback(
    () => fetchSp2kpNational().pipe(Effect.mapError((error) => new PriceFetchError({ kind: "request", message: error.message }))),
    [],
  )
  const { request, retry } = usePriceRequest("sp2kp-national", null, load)
  return (
    <NationalHntSection
      status={request.status}
      {...(request.status === "ready" ? { national: request.data } : {})}
      today={today}
      onRetry={retry}
    />
  )
}
