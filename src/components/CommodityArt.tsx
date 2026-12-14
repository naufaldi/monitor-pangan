import type { ReactNode } from "react"

const ART: Record<string, ReactNode> = {
  beras: (
    <>
      <path d="M11 25c2-7 7-11 13-11s11 4 13 11" />
      <path d="M17 21l2 1M23 18l2-1M29 20l2 1M20 24h2M27 24l2-1M33 23l1 1" />
      <path d="M7 25h34c0 8-7 13-17 13S7 33 7 25z" />
      <path d="M18 41h12" />
    </>
  ),
  "bawang-merah": (
    <>
      <path d="M15 20c-3 5-8 8-8 13a8 8 0 0 0 16 0c0-5-5-8-8-13z" />
      <path d="M15 20c0-4 1-8 4-11M15 20c-1-3-3-5-6-6M14 27c-1 3-2 6-1 9" />
      <path d="M31 15c-4 6-10 9-10 16a10 10 0 0 0 20 0c0-7-6-10-10-16z" />
      <path d="M31 15c0-4 2-8 5-10M31 15c-1-3-3-6-5-8M30 23c-2 4-3 8-2 13M34 25c1 3 1 7 0 10" />
    </>
  ),
  "bawang-putih": (
    <>
      <path d="M24 11c-2 5-13 9-13 18a13 10 0 0 0 26 0c0-9-11-13-13-18z" />
      <path d="M24 11V5M24 17c-3 5-4 12-2 21M24 17c3 5 4 12 2 21M17 24c-2 4-2 9 0 13M31 24c2 4 2 9 0 13" />
      <path d="M20 40l-1 3M24 40v3M28 40l1 3" />
    </>
  ),
  "cabai-merah": (
    <>
      <path d="M15 15c4 2 6 7 8 13s7 11 15 13c-10 3-19-2-22-10-2-6-2-12-1-16z" />
      <path d="M15 15c-1-3 0-7 4-9M12 15c2-2 5-2 7 0M19 24c1 4 3 8 6 11" />
    </>
  ),
  "cabai-rawit": (
    <>
      <path d="M14 15c3 6 3 15-1 25-3-9-3-18 1-25z" />
      <path d="M24 12c3 7 3 17-1 28-3-10-3-20 1-28z" />
      <path d="M34 15c3 6 3 15-1 25-3-9-3-18 1-25z" />
      <path d="M14 15c0-3 2-5 4-6M24 12c0-3 2-5 4-6M34 15c0-3 2-5 4-6" />
    </>
  ),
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
  "telur-ayam": (
    <>
      <path d="M31 39c-5 0-8-4-8-10s4-13 8-13 8 7 8 13-3 10-8 10z" />
      <path className="fill-paper" d="M18 41c-6 0-9-5-9-11S13 14 18 14s9 10 9 16-3 11-9 11z" />
      <path d="M14 24c1-3 2-5 4-6" />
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
  return commodityId in ART
}

/** Original ink line drawing of a commodity, or null for commodities without art. */
export function CommodityArt({ commodityId }: { commodityId: string }) {
  const art = ART[commodityId]
  if (art == null) return null
  return (
    <svg
      viewBox="0 0 48 48"
      className="size-12 @xl:size-16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {art}
    </svg>
  )
}
