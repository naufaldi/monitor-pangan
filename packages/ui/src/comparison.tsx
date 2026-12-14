import type { ReactNode } from "react"
import { cn } from "./primitives.tsx"

/** Where a price sits against a reference level at the same moment. Not a change over time. */
export type Relation = "above" | "below" | "equal"

/** Same data colors as the map scale: above is costlier (ember), below is cheaper (leaf-deep). */
export function relationTextClass(relation: Relation): string {
  switch (relation) {
    case "above":
      return "text-ember"
    case "below":
      return "text-leaf-deep"
    case "equal":
      return "text-slate"
    default: {
      const _exhaustive: never = relation
      return _exhaustive
    }
  }
}

type ComparisonProps = {
  relation: Relation
  /** Formatted text that names the reference or carries a sign, e.g. "Rp 3.600/kg di atas rata-rata nasional". */
  children: ReactNode
  className?: string
}

/** A level compared with a reference, such as a province against the national mean. No direction glyph. */
export function Comparison({ relation, children, className }: ComparisonProps) {
  return <span className={cn("tabular-nums font-semibold", relationTextClass(relation), className)}>{children}</span>
}
