import type { CommodityOption } from "#/components/CommoditySelect.tsx"
import { COMMODITIES } from "#/data/catalog.ts"
import { SP2KP_COMMODITIES } from "#/data/sp2kp-catalog.ts"

export const NATIONAL_ONLY_HINT = "Nasional · HNT"

/** Why the national-only staples are missing from the picker while a province is selected. */
export const NATIONAL_ONLY_NOTE =
  "Terigu, kedelai impor, ikan kembung, tahu dan tempe hanya punya harga nasional (HNT). Kembali ke nasional untuk melihatnya."

/**
 * Peta's commodity picker: every PIHPS commodity, plus the national-only HNT staples in their
 * shared groups while no province is selected. A province has no HNT price, so they are left out.
 */
export function homeCommodityOptions(provinceSelected: boolean): readonly CommodityOption[] {
  if (provinceSelected) return COMMODITIES
  return [
    ...COMMODITIES,
    ...SP2KP_COMMODITIES.map(({ id, name, group }) => ({ id, name, group, hint: NATIONAL_ONLY_HINT })),
  ]
}
