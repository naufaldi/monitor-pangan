import { Effect, Schema } from "effect"
import { Sp2kpNationalSchema } from "../data/sp2kp-schema.ts"
import { Sp2kpReadError, Sp2kpReadStore } from "./sp2kp-store.ts"

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } })

/** The national HNT path owns its errors; unrelated paths continue through the Worker. */
export const handleSp2kpRequest = Effect.fn("Sp2kpHTTP.handle")(function* (request: Request) {
  const url = new URL(request.url)
  if (url.pathname !== "/api/sp2kp/national") return null
  if (request.method !== "GET") return json({ error: "method" }, 405)
  if ([...url.searchParams.keys()].length > 0) return json({ error: "invalid" }, 400)
  const store = yield* Sp2kpReadStore
  return yield* store.national().pipe(
    Effect.flatMap(Schema.decodeUnknown(Sp2kpNationalSchema)),
    Effect.mapError((cause) => new Sp2kpReadError({ message: String(cause) })),
    Effect.map((national) => json(national)),
    Effect.catchAll(() => Effect.succeed(json({ error: "sp2kp_read_failed" }, 500))),
  )
})
