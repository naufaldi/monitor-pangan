import { Data, Effect, Schema } from "effect"
import { Sp2kpNationalSchema, type Sp2kpNational } from "./sp2kp-schema.ts"

export class Sp2kpFetchError extends Data.TaggedError("Sp2kpFetchError")<{
  readonly message: string
}> {}

const requestError = (cause: unknown) => new Sp2kpFetchError({ message: String(cause) })

/** Decode the national HNT payload once; a partial or malformed answer is never rendered. */
export const fetchSp2kpNational = Effect.fn("Sp2kpApi.national")(function* (fetcher: typeof fetch = fetch) {
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetcher("/api/sp2kp/national", { signal, cache: "no-store", headers: { accept: "application/json" } }),
    catch: requestError,
  })
  if (!response.ok) {
    // Drain the failed response body, or the connection stays open until it is collected.
    yield* Effect.tryPromise({ try: () => response.text(), catch: requestError })
    return yield* Effect.fail(new Sp2kpFetchError({ message: `HTTP ${response.status}` }))
  }
  const json = yield* Effect.tryPromise({ try: () => response.json() as Promise<unknown>, catch: requestError })
  const national: Sp2kpNational = yield* Schema.decodeUnknown(Sp2kpNationalSchema)(json).pipe(
    Effect.mapError(requestError),
  )
  return national
})
