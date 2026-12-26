import { useCallback } from "react"
import { Effect } from "effect"
import { Button, Delta, PriceTag, StatusMessage, cardClass, type Direction } from "@monitor-pangan/ui"
import { PriceFetchError } from "#/data/api-client.ts"
import { usePriceRequest } from "#/data/price-request.ts"
import { SP2KP_METHOD_FROM, type Sp2kpCommodity } from "#/data/sp2kp-catalog.ts"
import { fetchSp2kpNational } from "#/data/sp2kp-client.ts"
import type { Sp2kpNational } from "#/data/sp2kp-schema.ts"
import { formatDateLong, formatDateShort, formatRupiah } from "#/lib/format.ts"

export type Sp2kpSeries = Sp2kpNational["series"][number]

type NationalHntPriceProps = {
  commodity: Sp2kpCommodity
  status: "loading" | "error" | "ready"
  /** The series for `commodity` from the national HNT answer, once it is ready. */
  series?: Sp2kpSeries
  /** Civil today in Asia/Jakarta, or null until the clock resolves. */
  today: string | null
  /** Where a province pick leads, since this commodity has no provincial price. */
  provinceFallback: string
  onRetry: () => void
}

/** Two published HNT observations compare only within the method SP2KP uses since February 2026. */
export function hntChange(series: Sp2kpSeries): { direction: Direction; rp: number; prevDate: string } | null {
  const { latest, previous } = series
  if (latest == null || previous == null || previous.date < SP2KP_METHOD_FROM) return null
  const rp = latest.price - previous.price
  return { direction: rp > 0 ? "up" : rp < 0 ? "down" : "flat", rp, prevDate: previous.date }
}

/**
 * Satu Data Kemendag terms require "Sumber: Portal Satu Data Kementerian Perdagangan
 * (satudata.kemendag.go.id) – [Tahun], diolah kembali oleh …" on reused SP2KP prices. The year is
 * this series' survey year, or the civil year today while it has no observation.
 */
export function hntAttribution(series: Sp2kpSeries | undefined, today: string | null): string {
  const year = (series?.latest?.date ?? today)?.slice(0, 4)
  const portal = "Sumber: Portal Satu Data Kementerian Perdagangan (satudata.kemendag.go.id)"
  return `${year == null ? portal : `${portal} – ${year}`}, diolah kembali oleh Monitor Pangan.`
}

/** The survey date always qualifies the number; an older date says so in words. */
function surveyLine(date: string, today: string | null): string {
  const line = `Survei SP2KP ${formatDateLong(date)}`
  return today != null && date < today ? `${line} · bukan harga hari ini` : line
}

function SourceNote({
  series,
  today,
  provinceFallback,
}: Pick<NationalHntPriceProps, "series" | "today" | "provinceFallback">) {
  return (
    <div className="grid gap-1 text-xs text-slate">
      <p>
        HNT (Harga Nasional Tertimbang) SP2KP Kemendag adalah rata-rata tertimbang nasional. Ini bukan harga di setiap
        provinsi dan bukan angka PIHPS.
      </p>
      <p>{hntAttribution(series, today)}</p>
      <p className="mt-1 text-sm">
        Belum ada harga provinsi. Memilih provinsi beralih ke harga PIHPS {provinceFallback.toLowerCase()}.
      </p>
    </div>
  )
}

/** National HNT price for one national-only staple, with its own survey date and source below it. */
export function NationalHntPrice({
  commodity,
  status,
  series,
  today,
  provinceFallback,
  onRetry,
}: NationalHntPriceProps) {
  const label = `${commodity.name} · Nasional (HNT)`
  const note = <SourceNote {...(series != null ? { series } : {})} today={today} provinceFallback={provinceFallback} />
  const latest = series?.latest
  if (status !== "ready" || latest == null) {
    return (
      <aside aria-label="Ringkasan harga" className={cardClass("lg", "flex flex-col gap-3")}>
        <p className="text-sm text-slate">{label}</p>
        {status === "loading" ? (
          <StatusMessage tone="loading" title="Memuat harga HNT…" bare className="px-0 py-0">
            Mengambil harga nasional dari SP2KP Kemendag.
          </StatusMessage>
        ) : status === "error" ? (
          <StatusMessage
            tone="error"
            title="Harga HNT gagal dimuat"
            bare
            className="px-0 py-0"
            action={<Button onClick={onRetry}>Coba lagi</Button>}
          >
            Periksa koneksi lalu coba lagi.
          </StatusMessage>
        ) : (
          <StatusMessage tone="empty" title="Belum ada observasi HNT" bare className="px-0 py-0">
            SP2KP belum memuat harga nasional untuk komoditas ini.
          </StatusMessage>
        )}
        {note}
      </aside>
    )
  }
  const change = series == null ? null : hntChange(series)
  return (
    <PriceTag
      aria-label="Ringkasan harga"
      label={label}
      amount={formatRupiah(latest.price)}
      unit={commodity.unit}
      change={
        change == null ? (
          <span className="text-sm text-slate">Tanpa pembanding</span>
        ) : (
          <Delta direction={change.direction} className="font-bold">
            {`${change.rp === 0 ? "Tetap" : formatRupiah(change.rp, true)} sejak ${formatDateShort(change.prevDate)}`}
          </Delta>
        )
      }
      meta={surveyLine(latest.date, today)}
      footer={note}
    />
  )
}

/** Reads the national HNT endpoint on its own request. It never waits for, or feeds, a PIHPS snapshot. */
export function useSp2kpNational() {
  const load = useCallback(
    () =>
      fetchSp2kpNational().pipe(
        Effect.mapError((error) => new PriceFetchError({ kind: "request", message: error.message })),
      ),
    [],
  )
  return usePriceRequest("sp2kp-national", null, load)
}
