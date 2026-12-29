import { Data, Effect, Schema } from "effect"
import { AdminPihpsStatusSchema } from "#/data/admin-pihps-schema.ts"
import {
  AdminQueueSchema,
  AdminReviewedPageSchema,
  type DecideBody,
  type LaporanQuery,
  type Outlet,
  type PublicReport,
  type ReportsPayload,
  ReportsPayloadSchema,
  SubmitResponseSchema,
  type SubmitBody,
} from "#/data/laporan.ts"
import { LIST_PAGE_SIZE, MAX_PAGE_SIZE } from "#/lib/laporan.ts"

export class LaporanClientError extends Data.TaggedError("LaporanClientError")<{
  readonly status: number
}> {}

const failed = (status: number) => new LaporanClientError({ status })

const readJson = (response: Response) =>
  Effect.tryPromise({
    try: () => response.json() as Promise<unknown>,
    catch: () => failed(response.status),
  })

/** Public page of reviewed reports. */
export const fetchReports = (query: LaporanQuery, fetcher: typeof fetch = fetch) =>
  Effect.gen(function* () {
    const params = new URLSearchParams({
      outlet: query.outlet,
      window: query.windowOnly ? "1" : "0",
      limit: String(query.limit),
    })
    if (query.commodityId != null) params.set("commodityId", query.commodityId)
    if (query.cursor != null) params.set("cursor", query.cursor)
    const response = yield* Effect.tryPromise({
      try: () => fetcher(`/api/laporan?${params.toString()}`),
      catch: () => failed(0),
    })
    if (!response.ok) return yield* Effect.fail(failed(response.status))
    const json = yield* readJson(response)
    return yield* Schema.decodeUnknown(ReportsPayloadSchema)(json).pipe(Effect.mapError(() => failed(response.status)))
  })

/** Page bound for one 30-day window. The store has no matching total cap. */
export const WINDOW_MAX_PAGES = 20

/** The window holds more reviewed reports than the page bound can fetch. */
export class WindowCapacityError extends Data.TaggedError("WindowCapacityError") {}

const windowQuery = (outlet: Outlet, commodityId: string | null): LaporanQuery => ({
  outlet,
  commodityId,
  cursor: null,
  windowOnly: true,
  limit: MAX_PAGE_SIZE,
})

const completeWindow = (query: LaporanQuery, first: ReportsPayload, fetcher: typeof fetch) =>
  Effect.gen(function* () {
    const rows: PublicReport[] = [...first.rows]
    let cursor = first.nextCursor
    for (let page = 1; cursor != null && page < WINDOW_MAX_PAGES; page += 1) {
      const payload: ReportsPayload = yield* fetchReports({ ...query, cursor }, fetcher)
      rows.push(...payload.rows)
      cursor = payload.nextCursor
    }
    if (cursor != null) return yield* Effect.fail(new WindowCapacityError())
    return rows
  })

export const loadWindow = (outlet: Outlet, commodityId: string | null, fetcher: typeof fetch = fetch) =>
  Effect.gen(function* () {
    const query = windowQuery(outlet, commodityId)
    return yield* completeWindow(query, yield* fetchReports(query, fetcher), fetcher)
  })

export const loadSelectedWindow = (outlet: Outlet, commodityId: string | null, fetcher: typeof fetch = fetch) =>
  Effect.gen(function* () {
    const query = windowQuery(outlet, commodityId)
    const first = yield* fetchReports(query, fetcher)
    const boundary = first.listBoundary
    const rows = completeWindow(query, first, fetcher)
    if (boundary === undefined) {
      return yield* Effect.all(
        { rows, listed: fetchReports({ ...query, limit: LIST_PAGE_SIZE }, fetcher) },
        { concurrency: 2 },
      )
    }
    const listed =
      boundary === null
        ? first
        : {
            rows: first.rows.slice(0, boundary.visible),
            nextCursor: boundary.cursor,
            resumeCursor: boundary.cursor,
          }
    return { rows: yield* rows, listed }
  })

/** Turnstile site key. Null until the Worker secret is set. */
export const fetchTurnstileSiteKey = Effect.gen(function* () {
  const response = yield* Effect.tryPromise({
    try: () => fetch("/api/laporan/meta"),
    catch: () => failed(0),
  })
  if (!response.ok) return yield* Effect.fail(failed(response.status))
  const json = yield* readJson(response)
  if (typeof json !== "object" || json == null || !("turnstileSiteKey" in json)) return null
  const key = json.turnstileSiteKey
  return typeof key === "string" && key.length > 0 ? key : null
})

export const postReport = (body: SubmitBody, fetcher: typeof fetch = fetch) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () =>
        fetcher("/api/laporan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      catch: () => failed(0),
    })
    const json = yield* readJson(response)
    if (!response.ok) return yield* Effect.fail(failed(response.status))
    return yield* Schema.decodeUnknown(SubmitResponseSchema)(json).pipe(Effect.mapError(() => failed(response.status)))
  })

export const putPhoto = (uploadUrl: string, blob: Blob) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () => fetch(uploadUrl, { method: "PUT", body: blob, headers: { "content-type": "image/jpeg" } }),
      catch: () => failed(0),
    })
    if (!response.ok) return yield* Effect.fail(failed(response.status))
  })

// Admin calls carry the HttpOnly session cookie; the page never sees a credential.
const adminFetch = (path: string, init: RequestInit = {}) =>
  Effect.tryPromise({
    try: () => fetch(path, { ...init, credentials: "same-origin" }),
    catch: () => failed(0),
  })

const adminGet = (path: string) =>
  Effect.gen(function* () {
    const response = yield* adminFetch(path)
    if (!response.ok) return yield* Effect.fail(failed(response.status))
    return yield* readJson(response)
  })

/** True with a valid session, false when signed out. Other statuses fail. */
export const fetchAdminSession = () =>
  Effect.gen(function* () {
    const response = yield* adminFetch("/api/admin/session")
    if (response.status === 204) return true
    if (response.status === 401) return false
    return yield* Effect.fail(failed(response.status))
  })

/** Fails with the HTTP status: 401 wrong credentials, 429 throttled, 503 not configured, 403 cross-origin. */
export const signIn = (email: string, password: string) =>
  Effect.gen(function* () {
    const response = yield* adminFetch("/api/admin/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    })
    if (response.status !== 204) return yield* Effect.fail(failed(response.status))
  })

export const signOut = () =>
  Effect.gen(function* () {
    const response = yield* adminFetch("/api/admin/session", { method: "DELETE" })
    if (response.status !== 204) return yield* Effect.fail(failed(response.status))
  })

/** Pending queue, oldest submission first. */
export const fetchQueue = () =>
  Effect.gen(function* () {
    const json = yield* adminGet("/api/admin/queue")
    return yield* Schema.decodeUnknown(AdminQueueSchema)(json).pipe(Effect.mapError(() => failed(200)))
  })

const DecideResponseSchema = Schema.Struct({ changed: Schema.Boolean })

/** `changed: false` means the report already had this outcome; the server applied nothing. */
export const postDecisionResult = (body: DecideBody, fetcher: typeof fetch = fetch) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () =>
        fetcher("/api/admin/decide", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      catch: () => failed(0),
    })
    if (!response.ok) return yield* Effect.fail(failed(response.status))
    const json = yield* readJson(response)
    return yield* Schema.decodeUnknown(DecideResponseSchema)(json).pipe(Effect.mapError(() => failed(0)))
  })

export const postDecision = (body: DecideBody) => postDecisionResult(body).pipe(Effect.asVoid)

export type ReviewedDecision = "reviewed" | "rejected"

/** Decided rows of one outcome, newest decision first. */
export const fetchReviewed = (status: ReviewedDecision, cursor: string | null) =>
  Effect.gen(function* () {
    const query = new URLSearchParams({ status })
    if (cursor != null) query.set("cursor", cursor)
    const json = yield* adminGet(`/api/admin/reviewed?${query.toString()}`)
    return yield* Schema.decodeUnknown(AdminReviewedPageSchema)(json).pipe(Effect.mapError(() => failed(200)))
  })

/** Read-only PIHPS pipeline evidence for the signed-in admin. */
export const fetchAdminPihpsStatus = () =>
  Effect.gen(function* () {
    const json = yield* adminGet("/api/admin/pihps-status")
    return yield* Schema.decodeUnknown(AdminPihpsStatusSchema)(json).pipe(Effect.mapError(() => failed(200)))
  })

/** Object URL for a pending or decided photo. The caller revokes it. */
export const fetchAdminPhotoUrl = (id: string) =>
  Effect.gen(function* () {
    const response = yield* adminFetch(`/api/admin/foto/${id}`)
    if (response.status === 404) return null
    if (!response.ok) return yield* Effect.fail(failed(response.status))
    const blob = yield* Effect.tryPromise({
      try: () => response.blob(),
      catch: () => failed(response.status),
    })
    return URL.createObjectURL(blob)
  })
