import type { ReactNode } from "react"
import beras from "./market/beras.svg"
import cabaiMerah from "./market/cabai-merah.svg"
import cabaiRawit from "./market/cabai-rawit.svg"
import bawangMerah from "./market/bawang-merah.svg"
import bawangPutih from "./market/bawang-putih.svg"
import telurAyam from "./market/telur-ayam.svg"
import { cn } from "./primitives.tsx"

const illustrations: Record<string, string> = {
  beras,
  "cabai-merah": cabaiMerah,
  "cabai-rawit": cabaiRawit,
  "bawang-merah": bawangMerah,
  "bawang-putih": bawangPutih,
  "telur-ayam": telurAyam,
}

const lineArt: Record<string, ReactNode> = {
  "daging-ayam": (
    <>
      <path d="M22 26c-5-5-4-14 3-17 7-4 16 1 16 9 0 8-9 13-15 11z" />
      <path d="M22 26l-7 7M26 29l-7 7" />
      <path d="M15 33a3 3 0 1 0-4 3 3 3 0 1 0 4 4l4-4" />
      <path d="M29 14c3 0 6 2 7 5" />
    </>
  ),
  "daging-sapi": (
    <>
      <path d="M9 23c0-8 8-13 17-13s14 5 14 12-6 16-15 16S9 32 9 23z" />
      <path d="M13 24c2 7 8 10 16 9" />
      <circle cx="27" cy="21" r="3.5" />
    </>
  ),
  "gula-pasir": (
    <>
      <rect x="9" y="25" width="14" height="14" rx="2" />
      <rect x="25" y="25" width="14" height="14" rx="2" />
      <rect x="17" y="10" width="14" height="14" rx="2" />
      <path d="M13 29h1M30 31h1M21 15h1M34 35h1M15 35h1M26 18h1" />
    </>
  ),
  "minyak-goreng": (
    <>
      <path d="M20 5h8v5l3 4v26a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3V14l3-4z" />
      <path d="M17 20h14v14H17" />
      <path d="M24 23c-2 3-3 4-3 6a3 3 0 0 0 6 0c0-2-1-3-3-6z" />
    </>
  ),
}

export function hasCommodityArt(commodityId: string): boolean {
  return Object.hasOwn(illustrations, commodityId) || Object.hasOwn(lineArt, commodityId)
}

export function CommodityArt({ commodityId, className }: { commodityId: string; className?: string }) {
  const frame = cn("block aspect-[200/132] w-full max-w-36 shrink-0", className)
  if (Object.hasOwn(illustrations, commodityId)) {
    return <img alt="" width={200} height={132} className={frame} src={illustrations[commodityId]} />
  }
  if (!Object.hasOwn(lineArt, commodityId)) return null
  return (
    <svg viewBox="0 0 48 48" className={cn(frame, "fill-selected text-ink")} stroke="currentColor"
      strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {lineArt[commodityId]}
    </svg>
  )
}
