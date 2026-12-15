import beras from "./market/beras.svg"
import cabaiMerah from "./market/cabai-merah.svg"
import cabaiRawit from "./market/cabai-rawit.svg"
import bawangMerah from "./market/bawang-merah.svg"
import bawangPutih from "./market/bawang-putih.svg"
import telurAyam from "./market/telur-ayam.svg"
import dagingAyam from "./market/daging-ayam.svg"
import dagingSapi from "./market/daging-sapi.svg"
import gulaPasir from "./market/gula-pasir.svg"
import minyakGoreng from "./market/minyak-goreng.svg"
import { cn } from "./primitives.tsx"

const illustrations: Record<string, string> = {
  beras,
  "cabai-merah": cabaiMerah,
  "cabai-rawit": cabaiRawit,
  "bawang-merah": bawangMerah,
  "bawang-putih": bawangPutih,
  "telur-ayam": telurAyam,
  "daging-ayam": dagingAyam,
  "daging-sapi": dagingSapi,
  "gula-pasir": gulaPasir,
  "minyak-goreng": minyakGoreng,
}

export function hasCommodityArt(commodityId: string): boolean {
  return Object.hasOwn(illustrations, commodityId)
}

export function CommodityArt({ commodityId, className }: { commodityId: string; className?: string }) {
  const frame = cn("block aspect-[200/132] w-full max-w-36 shrink-0", className)
  if (!hasCommodityArt(commodityId)) return null
  return <img alt="" width={200} height={132} className={frame} src={illustrations[commodityId]} />
}
