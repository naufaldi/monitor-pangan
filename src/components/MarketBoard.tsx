import { Button, Card, CommodityArt, Delta, PageHeader, PriceAmount, priceBoardClass } from "@monitor-pangan/ui"
import { featuredCommodities } from "#/data/catalog.ts"
import { isOfficialSurveyDate, isSnapshotLoaded, provider, type Snapshot } from "#/data/snapshot-provider.ts"
import { formatDateShort, formatRupiah } from "#/lib/format.ts"
import { surveyChange, type PreviousSnapshot } from "#/lib/previous-survey.ts"

function loaded(date: string | null, id: string) {
  return date != null && isSnapshotLoaded(date, id) ? provider.snapshot(date, id) : null
}

type MarketBoardProps = {
  date: string
  previousDate: string | null
  commodityId: string
  current: Snapshot | null
  previous: PreviousSnapshot
  onSelect: (id: string) => void
}

export function MarketBoard({ date, previousDate, commodityId, current, previous, onSelect }: MarketBoardProps) {
  const entries = featuredCommodities.map(({ id, name }) => {
    const selected = id === commodityId
    const snapshot = selected ? current : loaded(date, id)
    const prior = selected ? null : loaded(previousDate, id)
    const comparison: PreviousSnapshot = selected
      ? previous
      : prior
        ? { status: "ready", snapshot: prior }
        : { status: "none" }
    const change = snapshot && surveyChange(snapshot, null, comparison, isOfficialSurveyDate)
    return { id, name, selected, price: snapshot?.nationalAvg, change }
  })
  const first = entries[0]?.change
  const coverage =
    first?.kind === "pair" &&
    entries.every(
      ({ change }) =>
        change?.kind === "pair" &&
        change.coverage.prev === first.coverage.prev &&
        change.coverage.now === first.coverage.now,
    )
      ? first.coverage
      : null

  return (
    <section aria-label="Papan harga nasional" className="grid gap-3">
      <PageHeader title="Harga" accent="Sembako" actions={<p>Harga eceran nasional · per kg</p>} />
      <Card variant="board" className={priceBoardClass}>
        {entries.map(({ id, name, selected, price, change }) => (
          <Button key={id} variant="tile" active={selected} onClick={() => onSelect(id)}>
            <CommodityArt commodityId={id} />
            <span>{name} </span>
            {price == null ? (
              <span>Belum tersedia</span>
            ) : (
              <>
                <PriceAmount amount={formatRupiah(price)} />
                {change?.kind === "pair" ? (
                  <Delta direction={change.direction}>
                    {change.rp === 0 ? "Tetap" : formatRupiah(change.rp, true)}
                  </Delta>
                ) : (
                  <span>{change?.kind === "pending" ? "Memuat…" : "Tanpa pembanding"}</span>
                )}
              </>
            )}
          </Button>
        ))}
      </Card>
      <p className="text-sm text-slate">
        {!isOfficialSurveyDate(date) ? (
          "Data contoh · bukan harga resmi."
        ) : previousDate && entries.some(({ change }) => change?.kind === "pair") ? (
          <>
            Perubahan sejak {formatDateShort(previousDate)}
            {coverage && ` (${coverage.prev} provinsi)`} hingga {formatDateShort(date)}
            {coverage && ` (${coverage.now} provinsi)`}. {!coverage && "Cakupan provinsi bisa berbeda."}
          </>
        ) : (
          `Harga ${formatDateShort(date)} · belum ada perbandingan survei.`
        )}
      </p>
    </section>
  )
}
