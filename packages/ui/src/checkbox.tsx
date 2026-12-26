import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from "react"
import { cn, focusRing } from "./primitives.tsx"

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Accessible name. Keep it specific, e.g. which row it selects. */
  label: ReactNode
  hideLabel?: boolean
  /** Some but not all of a group selected. */
  indeterminate?: boolean
}

/** Native checkbox inside its label, with a 44px hit area. */
export function Checkbox({ label, hideLabel = false, indeterminate = false, className, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current != null) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <label
      className={cn(
        "inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold text-ink has-disabled:cursor-not-allowed has-disabled:opacity-50",
        className,
      )}
    >
      <input
        ref={ref}
        type="checkbox"
        className={cn("size-5 shrink-0 cursor-pointer accent-ink disabled:cursor-not-allowed", focusRing)}
        {...rest}
      />
      <span className={cn(hideLabel && "sr-only")}>{label}</span>
    </label>
  )
}
