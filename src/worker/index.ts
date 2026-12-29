import { Cause, Context, Data, Duration, Effect, Exit, Layer, Schema } from "effect"
import { FreshPayloadSchema } from "../data/fresh-payload.ts"
import { CivilDateSchema } from "../data/price-schema.ts"
import { STATIC_LIVE_THROUGH } from "../data/fresh-prices.ts"
import { isOfficialPricePath } from "../data/health-client.ts"
import { adminAuthFromEnv, type LoginLimiter } from "./admin-auth.ts"
import { handleAdmin } from "./admin-http.ts"
import { d1PriceStoreLayer, defaultFreshEdgeCache, type D1Database } from "./d1-store.ts"
import { injectFreshScript } from "./html.ts"
import { ingestRecent, PihpsHttpLive, PriceStore } from "./ingest.ts"
import { handleLaporan, laporanEdgeFromEnv, laporanHttpError } from "./laporan-http.ts"
import { laporanStoreLayer, type PhotoBucket } from "./laporan-store.ts"
import { handlePriceRequest } from "./price-http.ts"
import { priceReadStoreLayer } from "./price-store.ts"
import { handleSp2kpRequest } from "./sp2kp-http.ts"
import { sp2kpReadStoreLayer } from "./sp2kp-store.ts"
import { refreshSp2kp, SP2KP_REFRESH_CRON, Sp2kpHistoryLive } from "./sp2kp-sync.ts"
import { sp2kpSyncStoreLayer } from "./sp2kp-sync-store.ts"
import { pihpsHealth } from "./pihps-health.ts"

export interface AssetFetcher {
  fetch(request: Request): Promise<Response>
}

export type WorkerEnv = {
  DB: D1Database
  ASSETS: AssetFetcher
  PHOTOS: PhotoBucket
  ADMIN_EMAIL?: string
  ADMIN_PASSWORD_HASH?: string
  ADMIN_SESSION_SECRET?: string
  ADMIN_LOGIN_LIMITER?: LoginLimiter
  TURNSTILE_SECRET?: string
  TURNSTILE_SITE_KEY?: string
  R2_ACCOUNT_ID?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
  R2_BUCKET_NAME?: string
  SP2KP_REFRESH_ENABLED?: string
}

class AssetError extends Data.TaggedError("AssetError")<{
  readonly message: string
}> {}

class Assets extends Context.Tag("Assets")<
  Assets,
  {
    readonly fetch: (request: Request) => Effect.Effect<Response, AssetError>
  }
>() {}

const assetsLayer = (assets: AssetFetcher) =>
  Layer.succeed(Assets, {
    fetch: (request) =>
      Effect.tryPromise({
        try: () => assets.fetch(request),
        catch: (cause) => new AssetError({ message: String(cause) }),
      }),
  })

export const workerLayer = (env: WorkerEnv) =>
  Layer.mergeAll(
    d1PriceStoreLayer(env.DB, defaultFreshEdgeCache()),
    priceReadStoreLayer(env.DB),
    sp2kpReadStoreLayer(env.DB),
    sp2kpSyncStoreLayer(env.DB),
    Sp2kpHistoryLive,
    PihpsHttpLive,
    assetsLayer(env.ASSETS),
    laporanStoreLayer(env.DB, env.PHOTOS),
    laporanEdgeFromEnv(env),
    adminAuthFromEnv(env),
  )

const freshJson = Effect.fn("Worker.freshJson")(function* (after: string) {
  const store = yield* PriceStore
  return yield* store.freshSince(after).pipe(
    Effect.flatMap(Schema.decodeUnknown(FreshPayloadSchema)),
    Effect.map((payload) => Response.json(payload, { headers: { "cache-control": "no-store" } })),
    Effect.catchAll(() =>
      Effect.logError({ event: "pihps_freshness_unavailable", surface: "api" }).pipe(
        Effect.as(
          Response.json({ error: "freshness_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } }),
        ),
      ),
    ),
  )
})

/** Longest an HTML shell waits for the optional fresh payload; the client refetches it. */
export const HTML_FRESH_BUDGET = Duration.seconds(1)

const stampAdminRobots = (html: string): string =>
  html.replace('name="robots" content="index, follow"', 'name="robots" content="noindex, nofollow"')

/** Serve the freshness API, and stamp HTML shells with the same payload. */
export const handleRequest = Effect.fn("Worker.handleRequest")(function* (request: Request) {
  const url = new URL(request.url)
  if (url.pathname === "/api/pihps/health") {
    if (request.method !== "GET")
      return Response.json(
        { error: "method_not_allowed" },
        { status: 405, headers: { allow: "GET", "cache-control": "no-store" } },
      )
    return yield* pihpsHealth()
  }
  const adminResponse = yield* handleAdmin(request)
  if (adminResponse != null) return adminResponse
  const laporan = yield* handleLaporan(request).pipe(
    Effect.catchAll((error) => {
      const response = laporanHttpError(error)
      if (response != null) return Effect.succeed(response)
      return Effect.fail(error)
    }),
  )
  if (laporan != null) return laporan
  const prices = yield* handlePriceRequest(request)
  if (prices != null) return prices
  const sp2kp = yield* handleSp2kpRequest(request)
  if (sp2kp != null) return sp2kp
  if (url.pathname === "/api/pihps/fresh") {
    if (request.method !== "GET")
      return Response.json(
        { error: "method_not_allowed" },
        { status: 405, headers: { allow: "GET", "cache-control": "no-store" } },
      )
    const after = url.searchParams.get("after") ?? STATIC_LIVE_THROUGH
    if (!Schema.is(CivilDateSchema)(after)) {
      return Response.json({ error: "after must be YYYY-MM-DD" }, { status: 400 })
    }
    return yield* freshJson(after)
  }

  const assets = yield* Assets
  const asset = yield* assets.fetch(request)
  const type = asset.headers.get("content-type") ?? ""
  if (!type.includes("text/html")) return asset
  const html = yield* Effect.tryPromise({
    try: () => asset.text(),
    catch: (cause) => new AssetError({ message: String(cause) }),
  })
  const receiptPage = /^\/laporan-status\/?$/.test(url.pathname)
  const store = yield* PriceStore
  // Only official price pages render the overlay; reports, admin and unknown URLs read no prices.
  const payload = !isOfficialPricePath(url.pathname)
    ? null
    : yield* store.freshSince(STATIC_LIVE_THROUGH).pipe(
        Effect.flatMap(Schema.decodeUnknown(FreshPayloadSchema)),
        Effect.timeout(HTML_FRESH_BUDGET),
        Effect.catchAll(() =>
          Effect.logError({ event: "pihps_freshness_unavailable", surface: "html" }).pipe(Effect.as(null)),
        ),
      )
  const headers = new Headers(asset.headers)
  headers.set("content-type", "text/html; charset=utf-8")
  headers.set("cache-control", "no-store")
  headers.delete("content-length")
  const admin = url.pathname === "/admin" || url.pathname === "/admin/"
  if (admin || receiptPage) headers.set("x-robots-tag", "noindex, nofollow")
  if (receiptPage) headers.set("referrer-policy", "no-referrer")
  const stamped = admin || receiptPage ? stampAdminRobots(html) : html
  return new Response(payload == null ? stamped : injectFreshScript(stamped, payload), {
    status: asset.status,
    headers,
  })
})

/** One survey day at the weekday trigger. */
const CRON_MAX_DAYS = 1

export const handleScheduled = Effect.fn("Worker.scheduled")(function* () {
  return yield* ingestRecent(CRON_MAX_DAYS)
})

export const handleSp2kpScheduled = Effect.fn("Worker.sp2kpScheduled")(function* (scheduledTime?: number) {
  return yield* refreshSp2kp(scheduledTime)
})

/** PIHPS first, then SP2KP: shared Free-plan connection and D1 limits, independent tables. */
export const handleCombinedScheduled = Effect.fn("Worker.combinedScheduled")(function* (
  sp2kpEnabled: boolean,
  scheduledTime?: number,
  cron?: string,
) {
  const pihps = yield* Effect.exit(handleScheduled())
  if (!sp2kpEnabled) {
    if (cron == null || cron === SP2KP_REFRESH_CRON) yield* Effect.logInfo({ event: "sp2kp_refresh_disabled", cron })
    if (Exit.isFailure(pihps)) return yield* Effect.failCause(pihps.cause)
    return
  }
  const sp2kp = yield* Effect.exit(handleSp2kpScheduled(scheduledTime))
  if (Exit.isFailure(pihps) && Exit.isFailure(sp2kp))
    return yield* Effect.failCause(Cause.sequential(pihps.cause, sp2kp.cause))
  if (Exit.isFailure(pihps)) return yield* Effect.failCause(pihps.cause)
  if (Exit.isFailure(sp2kp)) return yield* Effect.failCause(sp2kp.cause)
})

type WaitUntil = { waitUntil(promise: Promise<unknown>): void }
type ScheduledEvent = { cron?: string; scheduledTime?: number } | undefined

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return Effect.runPromise(
      handleRequest(request).pipe(
        Effect.provide(workerLayer(env)),
        Effect.catchAllCause((cause) =>
          Effect.logError(cause).pipe(Effect.as(Response.json({ error: "pihps" }, { status: 500 }))),
        ),
      ),
    )
  },
  scheduled(event: ScheduledEvent, env: WorkerEnv, ctx: WaitUntil): void {
    const cron = event?.cron
    const scheduledTime =
      typeof event?.scheduledTime === "number" && Number.isFinite(event.scheduledTime) ? event.scheduledTime : undefined
    const sp2kpEnabled = env.SP2KP_REFRESH_ENABLED === "true" && (cron == null || cron === SP2KP_REFRESH_CRON)
    ctx.waitUntil(
      Effect.runPromise(
        handleCombinedScheduled(sp2kpEnabled, scheduledTime, cron).pipe(Effect.provide(workerLayer(env))),
      ),
    )
  },
}
