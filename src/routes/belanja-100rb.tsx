import { useMemo, useState } from "react"
import { createFileRoute } from "@tanstack/react-router"
import {
  Card,
  CommodityArt,
  FieldSelect,
  LoadingStamp,
  PageShell,
  PriceAmount,
  SectionHeader,
  StatusMessage,
} from "@monitor-pangan/ui"
import groceries from "#/components/belanja/belanja.svg"
import { COMMODITIES } from "#/data/catalog.ts"
import { isOfficialSurveyDate, isSnapshotLoaded, liveSurveyDates, provider } from "#/data/snapshot-provider.ts"
import { usePriceFreshness, useVintage } from "#/data/vintage.tsx"
import { basketItems, budget, planBasket, sameBasketTotal, type BasketPrices } from "#/lib/belanja.ts"
import { formatDateLong, formatPrice, formatRupiah } from "#/lib/format.ts"

export const Route = createFileRoute("/belanja-100rb")({
  ssr: false,
  head: () => ({ meta: [{ title: "Rp 100 Ribu Dapat Apa? — Monitor Pangan" }] }),
  pendingComponent: () => <BelanjaPage pending />,
  pendingMinMs: 0,
  component: BelanjaPage,
})

function readSurvey() {
  const date = liveSurveyDates()
    .reverse()
    .find((day) => isOfficialSurveyDate(day) && isSnapshotLoaded(day))
  if (!date) return null
  const prices: BasketPrices = {}
  const snapshots = basketItems.map((id) => {
    const snapshot = provider.snapshot(date, id)
    prices[id] = snapshot.nationalAvg
    return { id, ...snapshot }
  })
  return { date, snapshots, prices }
}

function BelanjaPage({ pending = false }: { pending?: boolean }) {
  const [region, setRegion] = useState("")
  const rev = useVintage()
  const { freshness } = usePriceFreshness()
  const survey = useMemo(() => (pending ? null : readSurvey()), [pending, rev])
  const loading = pending || (!survey && freshness.status !== "ready")
  const provinces = provider.provinces()
  const local: BasketPrices = {}
  for (const snapshot of survey?.snapshots ?? []) {
    local[snapshot.id] = snapshot.rows.find((row) => row.regionCode === region)?.price ?? null
  }
  const basket = planBasket(region ? local : (survey?.prices ?? {}))
  const comparison = region && survey ? sameBasketTotal(basket, survey.prices) : null
  const place = provinces.find((p) => p.code === region)?.name ?? "Nasional"

  return (
    <PageShell>
      <div className="grid gap-5 lg:grid-cols-[4fr_5fr] lg:gap-10 lg:py-4">
        <section className="min-w-0">
          <div className="relative overflow-hidden bg-gold-soft px-5 pt-5 lg:px-8 lg:pt-8">
            <h2 className="font-display text-4xl leading-tight font-normal tracking-tight lg:text-5xl">
              Rp 100 Ribu <span className="block text-leaf-deep">Dapat Apa?</span>
            </h2>
            <img src={groceries} width="586" height="308" alt="" className="mx-auto my-2 w-56 lg:w-full" />
            <svg aria-hidden="true" className="-mx-8 h-3 w-[calc(100%+4rem)] text-leaf-deep">
              <pattern id="kain" width="24" height="12" patternUnits="userSpaceOnUse">
                <path fill="currentColor" d="M0 0h12v6H0zM12 6h12v6H12z" />
              </pattern>
              <rect
                x="-24"
                width="110%"
                height="100%"
                fill="url(#kain)"
                className={loading ? "motion-safe:animate-kain" : undefined}
              />
            </svg>
          </div>
          <FieldSelect
            label="Harga di"
            wrapperClassName="mt-4"
            disabled={pending}
            value={region}
            onChange={(event) => setRegion(event.target.value)}
          >
            <option value="">Nasional</option>
            {provinces.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </FieldSelect>
          {loading ? (
            <p role="status" className="mt-2 min-h-10 text-sm text-slate">
              Memuat daftar belanja…
            </p>
          ) : (
            survey && (
              <p className="mt-2 text-sm text-slate">
                PIHPS eceran · {formatDateLong(survey.date)}
                {!region && " · Rata-rata provinsi yang melapor untuk tiap bahan."}
              </p>
            )
          )}
        </section>
        <Card variant="board" className="min-w-0 self-start px-4 py-5 sm:px-7">
          <SectionHeader title="Daftar belanja" description={`Anggaran ${formatRupiah(budget)} · ${place}`} />
          <div aria-live="polite" aria-atomic="true" aria-busy={loading}>
            {!loading && (!survey || basket.total === 0) ? (
              <StatusMessage bare tone="empty" title={`Belum ada daftar untuk ${place}`}>
                {basket.lines.every((line) => line.price === null)
                  ? "Harga kelima bahan belum tersedia untuk survei ini. Coba wilayah lain."
                  : "Anggaran belum cukup untuk takaran terkecil yang tersedia."}
              </StatusMessage>
            ) : (
              <>
                <ul className="mt-3 divide-y divide-dashed divide-hairline">
                  {basket.lines.map(({ id, price, amount, cost }, index) => {
                    const commodity = survey?.snapshots[index]?.commodity ?? COMMODITIES.find((item) => item.id === id)!
                    const quantity =
                      amount >= 1000 ? `${(amount / 1000).toLocaleString("id-ID")} ${commodity.unit}` : `${amount} g`
                    return (
                      <li key={id} className="flex items-center gap-2 py-2 sm:gap-4">
                        <div className="w-12 shrink-0">
                          {loading ? (
                            <span
                              aria-hidden="true"
                              className="mx-auto grid size-8 place-items-center rounded-full bg-muted text-sm font-semibold text-slate"
                            >
                              {index + 1}
                            </span>
                          ) : (
                            <CommodityArt commodityId={id} />
                          )}
                        </div>
                        <div className="min-w-0">
                          <strong>{commodity.name}</strong>
                          {loading ? (
                            <div aria-hidden="true" className="flex h-5 items-center">
                              <span className="h-2 w-24 rounded-sm bg-muted" />
                            </div>
                          ) : (
                            <p className="text-sm text-slate">
                              {price === null
                                ? "Harga belum tersedia"
                                : amount === 0
                                  ? "Di luar anggaran"
                                  : `${quantity} × ${formatPrice(price, commodity.unit)}`}
                            </p>
                          )}
                        </div>
                        {loading ? (
                          <LoadingStamp index={index} className="ml-auto" />
                        ) : (
                          <span className="ml-auto shrink-0">
                            {amount ? <PriceAmount size="compact" amount={formatRupiah(cost)} /> : "—"}
                          </span>
                        )}
                      </li>
                    )
                  })}
                </ul>
                {survey && (
                  <>
                    <dl className="border-t-2 border-ink pt-3 tabular-nums">
                      <div className="flex flex-wrap items-baseline justify-between text-xl font-bold">
                        <dt>Total belanja</dt>
                        <dd>
                          <PriceAmount amount={formatRupiah(basket.total)} />
                        </dd>
                      </div>
                      <div className="mt-1 flex justify-between font-semibold text-leaf-deep">
                        <dt>Sisa uang</dt>
                        <dd>{formatRupiah(basket.remaining)}</dd>
                      </div>
                    </dl>
                    {comparison !== null && (
                      <p className="mt-3 text-sm">
                        Dengan jumlah yang sama, harga nasionalnya {formatRupiah(comparison)}.
                      </p>
                    )}
                    <p className="mt-4 text-sm text-slate">
                      Ini contoh untuk sekali belanja. Kami menambah bahan bergiliran sesuai urutan daftar, selama uang
                      cukup. Biaya tiap bahan dibulatkan ke atas ke rupiah penuh.
                    </p>
                    <details className="mt-2 text-sm text-slate">
                      <summary className="cursor-pointer py-2 font-semibold">Takaran dan batas tiap bahan</summary>
                      <ul>
                        {basket.lines.map(({ id, step, limit }, index) => (
                          <li key={id}>
                            {survey.snapshots[index]!.commodity.name}:{" "}
                            {step === 1000
                              ? "1 liter sekali saja"
                              : `${step} g per putaran, maksimal ${limit.toLocaleString("id-ID")} g`}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                )}
              </>
            )}
          </div>
        </Card>
      </div>
    </PageShell>
  )
}
