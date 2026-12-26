import type { ReactNode } from "react"
import {
  Button,
  Comparison,
  Delta,
  PriceTag,
  SectionHeader,
  Stat,
  StatList,
  StatusMessage,
  cardClass,
} from "@monitor-pangan/ui"
import { formatDateShort, formatPct, formatPrice, formatRupiah } from "#/lib/format.ts"
import { nationalComparison, nationalComparisonText } from "#/lib/national-comparison.ts"
import { changeCopy } from "#/lib/price-tag.ts"
import { noPairCopy, type SurveyChange } from "#/lib/previous-survey.ts"
import type { PriceUnit } from "#/data/catalog.ts"
import { CommodityArt, hasCommodityArt } from "./CommodityArt.tsx"

type ProvincePanelProps = {
  action?: ReactNode
  /** Clears the selected province, back to the national view. */
  onNational?: () => void
  commodityId?: string
  commodityName: string
  provinceName: string | null
  price: number | null
  average: number | null
  min: number | null
  max: number | null
  unit: PriceUnit
  date: string
  /** Change since the previous survey for the same scope; omitted when not requested. */
  change?: SurveyChange | null
  /** Set only after a deliberate, resolved selection change; replays the direction cue. */
  settleKey?: string | null
}

function ChangeLine({
  change,
  unit,
  scopeName,
  settleKey,
}: {
  change: SurveyChange
  unit: PriceUnit
  scopeName: string
  settleKey: string | null
}) {
  switch (change.kind) {
    case "pair":
      return (
        <Delta
          key={settleKey ?? "settled"}
          direction={change.direction}
          settle={settleKey != null}
          className="font-bold"
        >
          {changeCopy(change, unit)}
        </Delta>
      )
    case "pending":
      return <span className="text-sm text-slate">Memuat survei {formatDateShort(change.prevDate)}…</span>
    case "none":
      return <span className="text-sm text-slate">{noPairCopy(change, scopeName)}</span>
    default: {
      const _exhaustive: never = change
      return _exhaustive
    }
  }
}

function changeMeta(change: SurveyChange | null | undefined, date: string): string {
  const current = `Harga ${formatDateShort(date)}`
  return change?.kind === "pair" ? `Sejak survei ${formatDateShort(change.prevDate)} · ${current}` : current
}

/** National averages from different coverage are compared as averages, not as the same basket. */
function coverageNote(change: SurveyChange | null | undefined): string | null {
  if (change?.kind !== "pair" || change.coverage.now === change.coverage.prev) return null
  return `Rata-rata ${change.coverage.now} provinsi · survei sebelumnya ${change.coverage.prev} provinsi. Ini perbandingan rata-rata, bukan keranjang yang sama.`
}

/** Price tag for the selected province, or the national summary, with the change since the previous survey. */
export function ProvincePanel({
  action,
  onNational,
  commodityId,
  commodityName,
  provinceName,
  price,
  average,
  min,
  max,
  unit,
  date,
  change,
  settleKey = null,
}: ProvincePanelProps) {
  const art = commodityId != null && hasCommodityArt(commodityId) ? <CommodityArt commodityId={commodityId} /> : null
  const range =
    min == null || max == null ? null : (
      <StatList className="@xl:grid-cols-1 lg:grid-cols-2">
        <Stat label="Termurah" value={formatPrice(min, unit)} hint="antarprovinsi" />
        <Stat label="Termahal" value={formatPrice(max, unit)} hint="antarprovinsi" />
      </StatList>
    )
  const national =
    onNational == null ? null : (
      <Button variant="rect" className="mt-3" onClick={onNational}>
        Kembali ke nasional
      </Button>
    )
  const changeNode = (scopeName: string) =>
    change == null ? null : <ChangeLine change={change} unit={unit} scopeName={scopeName} settleKey={settleKey} />

  if (provinceName == null) {
    if (average == null) {
      return (
        <aside className={cardClass("lg", "flex flex-col")}>
          <p className="text-sm text-slate">{commodityName} · rata-rata nasional</p>
          <StatusMessage tone="empty" title="Tidak ada data" bare className="mt-3 px-0 py-0">
            Harga nasional belum tersedia untuk tanggal dan komoditas ini.
          </StatusMessage>
          <p className="tabular-nums mt-1 text-sm text-slate">{formatDateShort(date)}</p>
          {action}
        </aside>
      )
    }
    const note = coverageNote(change)
    return (
      <PriceTag
        aria-label="Ringkasan harga"
        label={`${commodityName} · Nasional`}
        amount={formatRupiah(average)}
        unit={unit}
        art={art}
        change={changeNode("nasional")}
        meta={changeMeta(change, date)}
        stub={range}
        footer={
          <>
            {note != null ? <p className="text-xs text-slate">{note}</p> : null}
            <p className="mt-2 text-sm text-slate">Klik provinsi di peta untuk melihat detail harganya.</p>
            {action}
          </>
        }
      />
    )
  }

  if (price == null) {
    return (
      <aside className={cardClass("lg", "flex flex-col")}>
        <p className="text-sm text-slate">
          {commodityName} · {formatDateShort(date)}
        </p>
        <SectionHeader title={provinceName} />
        <StatusMessage tone="empty" title="Tidak ada data" bare className="mt-3 px-0 py-0">
          Provinsi ini tidak disurvei PIHPS pada tanggal ini, atau sumbernya kosong.
        </StatusMessage>
        <div className="flex flex-wrap gap-2">
          {action}
          {national}
        </div>
      </aside>
    )
  }

  const comparison = nationalComparison(price, average)

  return (
    <PriceTag
      aria-label="Ringkasan harga"
      label={commodityName}
      heading={provinceName}
      amount={formatRupiah(price)}
      unit={unit}
      art={art}
      change={changeNode(provinceName)}
      meta={changeMeta(change, date)}
      stub={range}
      footer={
        <>
          {comparison != null && average != null ? (
            <>
              <p className="text-base">
                <Comparison relation={comparison.relation}>{nationalComparisonText(comparison, unit)}</Comparison>
              </p>
              <p className="tabular-nums mt-1 text-sm text-slate">
                {formatPct(comparison.pct)} vs rata-rata nasional {formatPrice(average, unit)} pada tanggal yang sama
              </p>
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {action}
            {national}
          </div>
        </>
      }
    />
  )
}
