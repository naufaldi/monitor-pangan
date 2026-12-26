import { Card, cn } from "./primitives.tsx"
import { StatusMessage } from "./status.tsx"

export function LoadingStamp({ index = 0, className }: { index?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("block h-4 w-16 origin-right rounded-sm bg-selected motion-safe:animate-receipt-stamp", className)}
      style={{ animationDelay: `calc(var(--duration-press) * ${index})` }}
    />
  )
}

type LoadingPanelProps = {
  title: string
  labels?: readonly string[]
  layout?: "rows" | "fields" | "chart" | "summary"
}

export function LoadingPanel({ title, labels, layout = "rows" }: LoadingPanelProps) {
  return (
    <Card padding="none" variant={layout === "chart" || layout === "summary" ? "board" : "default"}>
      <StatusMessage bare tone="loading" title={title} />
      {layout === "chart" && (
        <div aria-hidden="true" className="mx-4 mb-5 grid h-48 grid-rows-4 border-b border-l border-hairline">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="border-t border-dashed border-hairline pt-2 pl-3">
              <LoadingStamp index={index} />
            </div>
          ))}
        </div>
      )}
      {labels && (
        <div aria-hidden="true" className={cn("px-4 pb-4", layout === "summary" && "grid gap-3 sm:grid-cols-3")}>
          {labels.map((label, index) => (
            <div
              key={label}
              className={cn(
                "flex gap-2 border-t border-dashed border-hairline py-3 text-sm font-medium text-slate",
                layout === "rows" ? "items-center justify-between" : "flex-col",
              )}
            >
              {label}
              <div className={layout === "fields" ? "rounded-md border border-hairline bg-canvas p-3" : undefined}>
                <LoadingStamp index={index} />
              </div>
            </div>
          ))}
        </div>
      )}
      {!labels && layout !== "chart" && (
        <div className="px-4 pb-5">
          <LoadingStamp />
        </div>
      )}
    </Card>
  )
}
