import { Schema } from "effect"
import { PihpsHealthSchema } from "./health-schema.ts"
import { CivilDateSchema } from "./price-schema.ts"

/** Stored failure categories, mapped to safe reasons. `unknown` means the note did not match the recorded format. */
export const PihpsFailureReasonSchema = Schema.Literal("fetch", "decode", "store", "unexpected", "unknown")
export type PihpsFailureReason = typeof PihpsFailureReasonSchema.Type

export const AdminPihpsStatusSchema = Schema.Struct({
  health: PihpsHealthSchema,
  lastAttempt: Schema.NullOr(
    Schema.Struct({
      at: Schema.String,
      outcome: Schema.Literal("complete", "error"),
      targetDate: Schema.NullOr(CivilDateSchema),
      reason: Schema.NullOr(PihpsFailureReasonSchema),
      rowsUpserted: Schema.Number,
    }),
  ),
  lastImport: Schema.NullOr(
    Schema.Struct({
      at: Schema.String,
      targetDate: Schema.NullOr(CivilDateSchema),
      rowsUpserted: Schema.Number,
    }),
  ),
  unresolvedTradingDays: Schema.NullOr(Schema.Number),
})

export type AdminPihpsStatus = typeof AdminPihpsStatusSchema.Type
