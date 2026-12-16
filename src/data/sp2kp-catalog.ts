/** Kemendag SP2KP national HNT variants. Weighted national figures, never provincial. */
export type Sp2kpCommodity = {
  readonly id: string
  readonly name: string
  readonly unit: "kg"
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
  { id: "tepung-terigu", name: "Tepung Terigu", unit: "kg", variantId: 26, kode: "119001" },
  { id: "kedelai-impor", name: "Kedelai Impor", unit: "kg", variantId: 48, kode: "120001" },
  { id: "ikan-kembung", name: "Ikan Kembung", unit: "kg", variantId: 30, kode: "123001" },
  { id: "tahu-putih", name: "Tahu Putih", unit: "kg", variantId: 35, kode: "120003" },
  { id: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", variantId: 36, kode: "120004" },
]
