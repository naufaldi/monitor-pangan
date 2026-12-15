import type { ReactNode } from "react"
import { eyebrowClass } from "./layout.tsx"
import { cardClass, cn } from "./primitives.tsx"

type PriceAmountProps = {
  amount: string
  unit?: string
  size?: "compact" | "board" | "hero"
}

export function PriceAmount({ amount, unit, size = "board" }: PriceAmountProps) {
  const currency = amount.match(/^Rp\s*/)?.[0]
  return (
    <span className={cn(
      "inline-flex max-w-full flex-wrap items-baseline justify-center gap-x-1 font-price leading-tight font-bold tabular-nums",
      size === "compact" && "text-xl",
      size === "board" && "text-2xl sm:text-[2.1875rem]",
      size === "hero" && "text-4xl @xl:text-5xl",
    )}>
      <span className="min-w-0 wrap-anywhere">
        {currency && <span className="text-[0.62em]">{currency}</span>}
        {amount.slice(currency?.length ?? 0)}
      </span>
      {unit && <span className="font-sans text-sm text-slate">/{unit}</span>}
    </span>
  )
}

type PriceTagProps = {
  /** Accessible name of the region, e.g. "Ringkasan grafik". */
  "aria-label": string
  /** What and where, e.g. "Bawang Merah · Nasional". */
  label: ReactNode
  /** Optional section heading under the label, e.g. the selected province. */
  heading?: string
  /** Formatted amount without unit, e.g. "Rp 36.850". */
  amount: string
  /** Unit the amount is priced per. */
  unit: string
  /** A Delta with its own words, or nothing when there is no honest comparison. */
  change?: ReactNode
  /** Observed period and count. */
  meta?: ReactNode
  /** Decorative illustration. Fixed size, hidden from assistive technology. */
  art?: ReactNode
  /** Secondary facts behind the perforation, e.g. extremes. */
  stub?: ReactNode
  /** Caveat above the tag body, e.g. thin coverage. */
  notice?: ReactNode
  /** Secondary content under the price block: other comparisons, hints, one action. */
  footer?: ReactNode
  className?: string
}

/** Market-style price tag: one current price per unit, the change, and when it was observed. */
export function PriceTag({ label, heading, amount, unit, change, meta, art, stub, notice, footer, className, ...rest }: PriceTagProps) {
  return (
    <section
      aria-label={rest["aria-label"]}
      className={cardClass("none", cn("@container relative", className), "board")}
    >
      <span
        aria-hidden="true"
        className="absolute top-3 left-3 size-2.5 rounded-full border border-slate/40 bg-canvas"
      />
      <div className="grid gap-4 p-4 pl-7 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:p-5 @xl:pl-8">
        <div className="min-w-0">
          {notice != null ? <p className="mb-3 text-sm text-slate">{notice}</p> : null}
          <div className="flex items-start gap-4">
            {art != null ? (
              <div
                aria-hidden="true"
                className="grid w-1/4 max-w-36 shrink-0 place-items-center self-center"
              >
                {art}
              </div>
            ) : null}
            <div className="min-w-0">
              <div className={eyebrowClass}>{label}</div>
              {heading != null ? <h2 className="text-base font-bold text-ink">{heading}</h2> : null}
              <PriceAmount amount={amount} unit={unit} size="hero" />
              {change != null ? <p className="mt-1 text-base">{change}</p> : null}
              {meta != null ? <p className="mt-1 tabular-nums text-xs text-slate">{meta}</p> : null}
            </div>
          </div>
          {footer != null ? <div className="mt-3">{footer}</div> : null}
        </div>
        {stub != null ? (
          <div className="-mr-4 -ml-7 border-t border-dashed border-hairline px-4 pt-3 pl-7 @xl:m-0 @xl:border-t-0 @xl:border-l @xl:p-0 @xl:pl-5">
            {stub}
          </div>
        ) : null}
      </div>
    </section>
  )
}
