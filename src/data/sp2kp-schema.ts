import { Schema } from "effect"
import { CivilDateSchema } from "./price-schema.ts"
import { SP2KP_COMMODITIES, SP2KP_SOURCE_ID } from "./sp2kp-catalog.ts"

export const Sp2kpCommodityIdSchema = Schema.String.pipe(
  Schema.filter((id) => SP2KP_COMMODITIES.some((commodity) => commodity.id === id)),
)
export const Sp2kpPriceSchema = Schema.Number.pipe(Schema.finite(), Schema.int(), Schema.positive())
export const Sp2kpPointSchema = Schema.Struct({ date: CivilDateSchema, price: Sp2kpPriceSchema })

const SeriesSchema = Schema.Struct({
  commodityId: Sp2kpCommodityIdSchema,
  name: Schema.NonEmptyString,
  unit: Schema.Literal("kg"),
  latest: Schema.NullOr(Sp2kpPointSchema),
  previous: Schema.NullOr(Sp2kpPointSchema),
}).pipe(
  Schema.filter(
    (series) => series.previous == null || (series.latest != null && series.previous.date < series.latest.date),
  ),
)

/**
 * Public read model: the latest two stored observations per national variant, in catalog order.
 * A partial answer is rejected, so the UI never shows one commodity as if both were missing.
 */
export const Sp2kpNationalSchema = Schema.Struct({
  source: Schema.Literal(SP2KP_SOURCE_ID),
  series: Schema.Array(SeriesSchema),
}).pipe(
  Schema.filter(
    (national) =>
      national.series.length === SP2KP_COMMODITIES.length &&
      SP2KP_COMMODITIES.every((commodity, index) => national.series[index]?.commodityId === commodity.id),
  ),
)

export type Sp2kpNational = typeof Sp2kpNationalSchema.Type
