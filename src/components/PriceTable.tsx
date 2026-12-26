import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  Comparison,
  Panel,
  SearchInput,
  SegmentedControl,
  StatusMessage,
  cn,
  rowActionClass,
  selectedDetailRowClass,
  selectedRowClass,
  tableClass,
  tdClass,
  thClass,
} from "@monitor-pangan/ui"
import { formatDateShort, formatPct, formatPrice } from "#/lib/format.ts"
import { nationalComparison } from "#/lib/national-comparison.ts"
import { provinceFill } from "#/lib/province-fill.ts"
import { revealScrollLeft } from "#/lib/nav-scroll.ts"
import type { PriceUnit } from "#/data/catalog.ts"

export type TableRow = {
  regionCode: string
  name: string
  price: number | null
}

type PriceTableProps = {
  commodityName: string
  /** Survey date of the rows, or null when no survey stands behind them. */
  date: string | null
  rows: TableRow[]
  unit: PriceUnit
  average: number | null
  initialSort?: SortKey
  selectedCode: string | null
  onSelect: (code: string) => void
  /** Compact result shown directly under the selected row, or above the table while a search hides that row. */
  selectedDetail?: ReactNode
}

type SortKey = "price-desc" | "price-asc" | "name"

/** Rows shown are not prices observed: count both, scoped to the current search. */
export function tableCoverage(visible: readonly TableRow[], total: number): string {
  const priced = visible.filter((row) => row.price != null).length
  const shown =
    visible.length === total ? `${total} provinsi ditampilkan` : `${visible.length} dari ${total} provinsi ditampilkan`
  return `${shown} · ${priced} ada harga`
}

/** Scroll only the table box, never the page, so the selected row and its detail sit inside it. */
function revealSelectedRow(scroller: HTMLElement | null) {
  const row = scroller?.querySelector<HTMLElement>("tr[aria-selected=true]")
  if (scroller == null || row == null) return
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop
  const detail = row.nextElementSibling
  const last = detail instanceof HTMLElement && !detail.hasAttribute("tabindex") ? detail : row
  const header = scroller.querySelector("thead")?.getBoundingClientRect().height ?? 0
  const top = row.getBoundingClientRect().top - origin - header
  const bottom = last.getBoundingClientRect().bottom - origin
  scroller.scrollTop = revealScrollLeft(
    { scrollLeft: scroller.scrollTop, width: scroller.clientHeight },
    { left: top, right: bottom },
    0,
  )
}

/** Sortable, searchable province price table synced with the map. */
export function PriceTable({
  commodityName,
  date,
  rows,
  unit,
  average,
  initialSort = "price-desc",
  selectedCode,
  onSelect,
  selectedDetail,
}: PriceTableProps) {
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<SortKey>(initialSort)

  const scrollerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Runs after the router restores remembered scroll positions on back/forward.
    const frame = requestAnimationFrame(() => revealSelectedRow(scrollerRef.current))
    return () => cancelAnimationFrame(frame)
  }, [selectedCode, sort, query])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q === "" ? rows : rows.filter((r) => r.name.toLowerCase().includes(q))
    return [...filtered].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "id")
      if (a.price == null && b.price == null) return 0
      if (a.price == null) return 1
      if (b.price == null) return -1
      return sort === "price-asc" ? a.price - b.price : b.price - a.price
    })
  }, [rows, query, sort])

  return (
    <Panel
      className="min-w-0 self-start"
      title={`Harga ${commodityName} per provinsi`}
      description={
        <span className="tabular-nums">
          {date == null ? null : `${formatDateShort(date)} · `}
          {tableCoverage(visible, rows.length)}
        </span>
      }
      headerExtra={
        <div className="grid w-full gap-2">
          <SearchInput label="Cari provinsi" value={query} onValueChange={setQuery} placeholder="Cari provinsi…" />
          <SegmentedControl
            label="Urutkan"
            options={
              [
                { value: "price-asc", label: "Termurah" },
                { value: "price-desc", label: "Termahal" },
                { value: "name", label: "Nama A–Z" },
              ] as const
            }
            value={sort}
            onChange={setSort}
            className="grid w-full grid-cols-3"
            itemClassName="px-1"
          />
        </div>
      }
    >
      {selectedCode != null && selectedDetail != null && !visible.some((row) => row.regionCode === selectedCode) ? (
        // The selected row is filtered out by the search; its result and link stay with the table instead of vanishing.
        <div className={cn(selectedDetailRowClass, "border-b border-hairline px-4 py-3")}>{selectedDetail}</div>
      ) : null}
      <div ref={scrollerRef} className="@container max-h-[480px] overflow-auto">
        <table className={tableClass}>
          <thead className="sticky top-0">
            <tr>
              <th className={thClass("start")}>Provinsi</th>
              <th className={thClass("end")}>
                Harga<span className="@lg:hidden"> · vs nasional</span>
              </th>
              <th className={thClass("end", "hidden @lg:table-cell")}>vs nasional</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const price = r.price
              const missing = price == null
              const comparison = nationalComparison(price, average)
              const selected = r.regionCode === selectedCode
              return (
                <Fragment key={r.regionCode}>
                  <tr
                    tabIndex={0}
                    aria-selected={selected}
                    onClick={() => onSelect(r.regionCode)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        onSelect(r.regionCode)
                      }
                    }}
                    className={cn(rowActionClass, selected && selectedRowClass)}
                  >
                    <td className={tdClass("start", "font-medium")}>
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-3 shrink-0 rounded-sm"
                          style={{ backgroundColor: provinceFill(price, average).fillColor }}
                        />
                        {r.name}
                      </span>
                    </td>
                    <td className={tdClass("end", "font-semibold")}>
                      {missing ? "Tidak ada data" : formatPrice(price, unit)}
                      {comparison != null ? (
                        <span className="relative block text-xs @lg:hidden">
                          <span className="sr-only">vs nasional </span>
                          <Comparison relation={comparison.relation}>{formatPct(comparison.pct)}</Comparison>
                        </span>
                      ) : null}
                    </td>
                    <td className={tdClass("end", "hidden @lg:table-cell")}>
                      {comparison == null ? (
                        <span className="text-slate">—</span>
                      ) : (
                        <Comparison relation={comparison.relation}>{formatPct(comparison.pct)}</Comparison>
                      )}
                    </td>
                  </tr>
                  {selected && selectedDetail != null ? (
                    <tr className={selectedDetailRowClass}>
                      <td colSpan={3} className={tdClass("start", "pt-0")}>
                        {selectedDetail}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {visible.length === 0 ? (
        <StatusMessage tone="empty" title="Tidak ada provinsi yang cocok dengan pencarian." bare />
      ) : null}
    </Panel>
  )
}
