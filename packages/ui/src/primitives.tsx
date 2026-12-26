import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, Ref, SelectHTMLAttributes } from "react"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/** Keyboard focus ring shared by every interactive primitive. */
export const focusRing =
  "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

export const controlFeedback =
  "cursor-pointer transition-[scale,background-color,border-color,color] duration-(--duration-hover) ease-control active:scale-[0.97] active:duration-(--duration-press) motion-reduce:transition-none motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:active:scale-100"

const lightControlSurface =
  "not-disabled:hover:border-slate/40 not-disabled:hover:bg-muted not-disabled:active:bg-selected"

export type ButtonVariant = "pill" | "rect" | "primary" | "tile"

export function buttonClass(variant: ButtonVariant = "pill", active = false, className?: string): string {
  const surface = active
    ? "border-ink bg-ink text-paper not-disabled:hover:bg-ink/90 not-disabled:active:bg-ink/82"
    : cn("border-hairline bg-paper text-ink", lightControlSurface)
  const tileSurface = active
    ? "bg-highlight text-ink not-disabled:hover:bg-highlight"
    : "bg-paper text-ink not-disabled:hover:bg-selected"
  return cn(
    "inline-flex min-h-11 items-center justify-center border text-center text-sm font-semibold disabled:opacity-50",
    controlFeedback,
    focusRing,
    variant === "pill" && ["rounded-full px-4 py-2", surface],
    variant === "rect" && ["tabular-nums rounded-lg px-3 py-1.5", surface],
    variant === "primary" &&
      "rounded-lg px-4 py-2 border-leaf-deep bg-leaf-deep text-paper not-disabled:hover:bg-leaf-deep/94 not-disabled:active:bg-leaf-deep/88",
    variant === "tile" && [
      "relative min-w-0 flex-col gap-1 border-0 px-1 py-3 leading-tight font-bold wrap-anywhere focus-visible:outline-offset-[-4px] sm:text-base",
      tileSurface,
    ],
    className,
  )
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  active?: boolean
  ref?: Ref<HTMLButtonElement>
}

export function Button({
  variant = "pill",
  active = false,
  className,
  type = "button",
  ref,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="button"
      aria-pressed={variant === "tile" ? active : undefined}
      className={buttonClass(variant, active, className)}
      {...rest}
    >
      {children}
      {variant === "tile" ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-ink text-xs text-paper transition-[opacity,scale] motion-reduce:transition-none sm:top-2 sm:right-2 sm:size-6",
            active
              ? "scale-100 opacity-100 duration-(--duration-reveal) ease-reveal"
              : "scale-50 opacity-0 duration-(--duration-dismiss) ease-control",
          )}
        >
          ✓
        </span>
      ) : null}
    </button>
  )
}

export type CardPadding = "none" | "md" | "lg"

export type CardVariant = "default" | "board"

export function cardClass(padding: CardPadding = "none", className?: string, variant: CardVariant = "default"): string {
  return cn(
    "rounded-xl border border-hairline bg-paper",
    variant === "board" && "border-2 border-ink shadow-board",
    padding === "md" && "p-4",
    padding === "lg" && "p-5",
    className,
  )
}

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  padding?: CardPadding
  variant?: CardVariant
}

export function Card({ padding = "none", variant = "default", className, ...rest }: CardProps) {
  return <div data-slot="card" className={cardClass(padding, className, variant)} {...rest} />
}

export type BadgeTone = "ember" | "neutral"

export function badgeClass(tone: BadgeTone = "ember", className?: string): string {
  return cn(
    "tabular-nums rounded-full px-3 py-1 text-xs font-semibold",
    tone === "ember" ? "bg-ember-soft text-ember" : "bg-muted text-slate",
    className,
  )
}

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: BadgeTone
}

export function Badge({ tone = "ember", className, ...rest }: BadgeProps) {
  return <span data-slot="badge" className={badgeClass(tone, className)} {...rest} />
}

export function inputClass(className?: string): string {
  return cn(
    "min-h-11 rounded-lg border border-hairline bg-paper px-3 py-1.5 text-base md:text-sm aria-invalid:border-ember",
    focusRing,
    className,
  )
}

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>
}

export function Input({ className, ref, ...rest }: InputProps) {
  return <input ref={ref} data-slot="input" className={inputClass(className)} {...rest} />
}

export function selectClass(className?: string): string {
  return cn(
    "min-h-11 rounded-lg border border-hairline bg-paper px-3 py-1.5 text-base md:text-sm font-semibold disabled:opacity-50",
    controlFeedback,
    lightControlSurface,
    "active:scale-[0.99]",
    focusRing,
    className,
  )
}

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  ref?: Ref<HTMLSelectElement>
}

export function Select({ className, ref, ...rest }: SelectProps) {
  return <select ref={ref} data-slot="select" className={selectClass(className)} {...rest} />
}
