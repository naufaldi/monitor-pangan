import type { ReactNode } from "react"
import { buttonClass, cn, focusRing } from "./primitives.tsx"

/** Main column for every route. */
export const pageShellClass = "mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4"

/** Sticky filter bar under the header. Sits above table sticky headers. */
export const stickyToolbarClass =
  "sticky top-0 z-(--z-toolbar) -mx-4 border-b border-hairline bg-canvas/90 px-4 py-2 backdrop-blur"

/** Small label above a value or a card body. */
export const eyebrowClass = "text-xs font-semibold text-slate"

/** Non-interactive content attached to a selected row, e.g. its detail row. Same surface, no hover. */
export const selectedDetailRowClass = "bg-selected shadow-[inset_3px_0_0_var(--color-ink)]"

/** Selected list or table row. Neutral, never a data color. */
export const selectedRowClass = `${selectedDetailRowClass} hover:bg-hairline active:bg-ink/15`

export const rowActionClass = cn(
  "cursor-pointer hover:bg-muted active:bg-selected",
  focusRing,
  "focus-visible:outline-offset-[-2px]",
)

type PageHeaderProps = {
  title: string
  accent?: string
  description?: ReactNode
  actions?: ReactNode
  /** Toolbar-first pages keep the heading for screen readers only. */
  visuallyHidden?: boolean
}

/** One h2 per route, the same size everywhere. */
export function PageHeader({ title, accent, description, actions, visuallyHidden = false }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-3", visuallyHidden && "sr-only")}>
      <div className="flex min-w-0 flex-col gap-2">
        <h2 className="font-display text-3xl leading-tight font-normal tracking-tight text-balance wrap-anywhere sm:text-[2.875rem]">
          {title}
          {accent && (
            <>
              {" "}
              <span className="market-accent">{accent}</span>
            </>
          )}
        </h2>
        {description != null ? <p className="text-sm text-slate">{description}</p> : null}
      </div>
      {actions}
    </header>
  )
}

type SectionHeaderProps = {
  title: ReactNode
  description?: ReactNode
  className?: string
}

/** Heading for a card or section inside a page. */
export function SectionHeader({ title, description, className }: SectionHeaderProps) {
  return (
    <div className={cn("min-w-0", className)}>
      <h2 className="font-display text-xl leading-snug font-normal tracking-tight wrap-anywhere sm:text-2xl">
        {title}
      </h2>
      {description != null ? <p className="text-sm text-slate">{description}</p> : null}
    </div>
  )
}

type ShellProps = { className?: string; children: ReactNode }

/** <main> for every route. Pass `className="max-w-md"` for narrow forms. */
export function PageShell({ className, children }: ShellProps) {
  return <main className={cn(pageShellClass, className)}>{children}</main>
}

/** Sticky filter bar. Children lay out in a wrapping row. */
export function StickyToolbar({ className, children }: ShellProps) {
  return (
    <div className={cn(stickyToolbarClass, className)}>
      <div className="flex flex-wrap items-end gap-2">{children}</div>
    </div>
  )
}

/** Nav link pill. Apply to the router <Link> itself, so the hit area equals the pill. */
export function navPillClass(active: boolean): string {
  return buttonClass("pill", active, "inline-flex shrink-0 scroll-mx-1 items-center whitespace-nowrap")
}
