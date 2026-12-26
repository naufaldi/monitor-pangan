import {
  CommodityArt,
  Delta,
  Panel,
  PriceAmount,
  StatusMessage,
  cn,
  eyebrowClass,
  rowActionClass,
  selectedRowClass,
} from "@monitor-pangan/ui"
import { formatPct, formatRupiah, formatSeriesDate } from "#/lib/format.ts"
import type { MoverItem } from "#/lib/movers.ts"

type MoversListProps = {
  items: MoverItem[]
  activeId: string
  onSelect: (id: string) => void
  rangeLabel: string
  scopeLabel: string
  aggregationLabel: string
  totalCount: number
}

/** Only observed comparisons are ranked; every row names its effective endpoints. */
export function MoversList({
  items,
  activeId,
  onSelect,
  rangeLabel,
  scopeLabel,
  aggregationLabel,
  totalCount,
}: MoversListProps) {
  const missing = totalCount - items.length
  const description = `${scopeLabel} · ${aggregationLabel} · ${rangeLabel}. Urut dari perubahan terbesar.${missing > 0 ? ` ${missing} komoditas belum memiliki dua observasi yang dapat dibandingkan.` : ""}`
  if (items.length === 0) {
    return (
      <Panel title="Pergerakan harga" description={description}>
        <StatusMessage tone="empty" title="Cakupan belum cukup" bare>
          Perlu setidaknya dua observasi untuk menghitung perubahan pada wilayah dan rentang ini.
        </StatusMessage>
      </Panel>
    )
  }

  const up = items.filter((item) => item.direction === "up").sort((a, b) => b.changePct - a.changePct)
  const down = items.filter((item) => item.direction === "down").sort((a, b) => a.changePct - b.changePct)
  const flat = items.filter((item) => item.direction === "flat")

  const groups: Array<{ title: string; rows: MoverItem[] }> = [
    { title: "Naik", rows: up },
    { title: "Turun", rows: down },
  ]
  if (flat.length > 0) groups.push({ title: "Stabil", rows: flat })

  return (
    <Panel title="Pergerakan harga" description={description}>
      {groups.map((group) =>
        group.rows.length === 0 ? null : (
          <div key={group.title} className="border-b border-hairline last:border-b-0">
            <h3 className={cn(eyebrowClass, "px-4 pt-3")}>{group.title}</h3>
            <ul>
              {group.rows.map((item) => {
                const active = item.commodityId === activeId
                return (
                  <li key={item.commodityId}>
                    <button
                      type="button"
                      onClick={() => onSelect(item.commodityId)}
                      aria-pressed={active}
                      className={cn(
                        "flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2 text-left tabular-nums",
                        rowActionClass,
                        active && selectedRowClass,
                      )}
                    >
                      <CommodityArt commodityId={item.commodityId} className="max-w-14" />
                      <span className="flex min-w-0 flex-1 flex-col items-start leading-tight">
                        <span className="text-sm font-medium">{item.name}</span>
                        <PriceAmount amount={formatRupiah(item.lastPrice)} unit={item.unit} size="compact" />
                        <span className="text-xs text-slate">
                          {formatSeriesDate(item.from, item.resolution)} – {formatSeriesDate(item.to, item.resolution)}
                        </span>
                      </span>
                      <Delta direction={item.direction} className="shrink-0 whitespace-nowrap text-sm">
                        {formatPct(item.changePct)}
                      </Delta>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ),
      )}
    </Panel>
  )
}
