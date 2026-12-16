/** Kemendag SP2KP national HNT variants. Weighted national figures, never provincial. */
export type Sp2kpCommodity = {
  readonly id: string
  readonly name: string
  readonly unit: "kg"
  /** Display group shared with the PIHPS commodities in the grouped commodity picker. */
  readonly group: string
  /** SP2KP variant id used by the public history endpoint. */
  readonly variantId: number
  /** SP2KP variant code, kept for provenance. */
  readonly kode: string
}

export const SP2KP_SOURCE_ID = "sp2kp-hnt"

/**
 * The SP2KP dashboard footnotes the HNT method "Per Februari 2026"; the About page says the
 * earlier national figure used a different mean. Earlier values are not stored as HNT.
 */
export const SP2KP_METHOD_FROM = "2026-02-01"

export const SP2KP_COMMODITIES: readonly Sp2kpCommodity[] = [
  { id: "tepung-terigu", name: "Tepung Terigu", unit: "kg", group: "Bahan pokok", variantId: 26, kode: "119001" },
  { id: "kedelai-impor", name: "Kedelai Impor", unit: "kg", group: "Bahan pokok", variantId: 48, kode: "120001" },
  { id: "ikan-kembung", name: "Ikan Kembung", unit: "kg", group: "Protein", variantId: 30, kode: "123001" },
  { id: "tahu-putih", name: "Tahu Putih", unit: "kg", group: "Protein", variantId: 35, kode: "120003" },
  { id: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", group: "Protein", variantId: 36, kode: "120004" },
]

/** National-only staples have no provincial price, so they are never offered beside a selected province. */
export function nationalOnlyCommodity(id: string | undefined): Sp2kpCommodity | undefined {
  return SP2KP_COMMODITIES.find((commodity) => commodity.id === id)
}
