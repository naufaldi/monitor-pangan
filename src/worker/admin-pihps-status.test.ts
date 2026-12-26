import { assert, it } from "@effect/vitest"
import { Effect, TestClock } from "effect"
import { tradingDaysFromThrough } from "../lib/civil-date.ts"
import { handleRequest, workerLayer, type WorkerEnv } from "./index.ts"
import { sqliteFixture } from "./sqlite-test.ts"

const ORIGIN = "https://monitor.example"
const PASSWORD = "synthetic-password-for-tests"
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const passwordHash = Effect.promise(() => {
  const salt = new Uint8Array(16).fill(3)
  return crypto.subtle
    .importKey("raw", new TextEncoder().encode(PASSWORD), "PBKDF2", false, ["deriveBits"])
    .then((key) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256))
    .then((bits) => `pbkdf2-sha256$100000$${b64(salt)}$${b64(new Uint8Array(bits))}`)
})

const setup = Effect.gen(function* () {
  const fixture = yield* sqliteFixture
  for (const date of tradingDaysFromThrough("2026-09-17", "2026-12-09")) yield* fixture.coverage(date, "live")
  yield* fixture.price("2026-12-09", "31", 15000)
  const job = (at: string, status: string, rows: number, note: string | null) =>
    Effect.sync(() =>
      fixture.sqlite
        .prepare(
          "INSERT INTO job_runs (started_at, source_id, status, rows_upserted, note) VALUES (?, 'pihps', ?, ?, ?)",
        )
        .run(at, status, rows, note),
    )
  const env = {
    DB: fixture.db,
    ASSETS: { fetch: () => Promise.resolve(new Response("shell")) },
    PHOTOS: {
      get: () => Promise.resolve(null),
      put: () => Promise.resolve(undefined),
      delete: () => Promise.resolve(undefined),
    },
    ADMIN_EMAIL: "pemilik@example.test",
    ADMIN_PASSWORD_HASH: yield* passwordHash,
    ADMIN_SESSION_SECRET: "synthetic-session-secret-0123456789abcdef",
    ADMIN_LOGIN_LIMITER: { limit: () => Promise.resolve({ success: true }) },
  } as WorkerEnv
  const call = (path: string, init: RequestInit = {}) =>
    handleRequest(new Request(`${ORIGIN}${path}`, init)).pipe(Effect.provide(workerLayer(env)))
  const login = call("/api/admin/session", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ email: "pemilik@example.test", password: PASSWORD }),
  })
  return { call, login, job, fixture }
})
const json = (response: Response) => Effect.promise(() => response.json() as Promise<Record<string, unknown>>)

it.effect("signed-in admins see the last attempt, last real import, backlog and a safe failure reason", () =>
  Effect.gen(function* () {
    const admin = yield* setup
    yield* admin.job("2026-12-09T10:15:00.000Z", "complete", 280, "target=2026-12-09 category=complete")
    yield* admin.job("2026-12-10T07:15:00.000Z", "complete", 0, "target=none category=complete")
    yield* admin.job("2026-12-11T07:15:00.000Z", "error", 0, "target=2026-12-10 category=PihpsFetchError")
    yield* TestClock.setTime("2026-12-11T12:00:00Z")
    const cookie = ((yield* admin.login).headers.get("set-cookie") ?? "").split(";")[0] ?? ""
    const response = yield* admin.call("/api/admin/pihps-status", { headers: { cookie } })
    assert.strictEqual(response.status, 200)
    assert.strictEqual(response.headers.get("cache-control"), "no-store")
    const body = yield* json(response)
    assert.deepStrictEqual(body.lastAttempt, {
      at: "2026-12-11T07:15:00.000Z",
      outcome: "error",
      targetDate: "2026-12-10",
      reason: "fetch",
      rowsUpserted: 0,
    })
    assert.deepStrictEqual(body.lastImport, {
      at: "2026-12-09T10:15:00.000Z",
      targetDate: "2026-12-09",
      rowsUpserted: 280,
    })
    assert.strictEqual(body.unresolvedTradingDays, 2)
    const health = body.health as Record<string, unknown>
    assert.strictEqual(health.status, "degraded")
    assert.strictEqual(health.oldestUnresolvedDate, "2026-12-10")
    assert.strictEqual(health.latestPricedDate, "2026-12-09")
    const publicHealth = yield* json(yield* admin.call("/api/pihps/health"))
    assert.deepStrictEqual(Object.keys(publicHealth).sort(), [
      "checkedAt",
      "lastAttemptAt",
      "lastAttemptOutcome",
      "lastSuccessfulRunAt",
      "latestCheckedDate",
      "latestPricedDate",
      "oldestUnresolvedDate",
      "status",
    ])
  }),
)

it.effect("unrecognised job notes never reach the admin as raw text", () =>
  Effect.gen(function* () {
    const admin = yield* setup
    yield* admin.job(
      "2026-12-11T07:15:00.000Z",
      "error",
      0,
      "target=2026-12-10 category=PihpsFetchError detail=https://internal.example/secret-token",
    )
    yield* TestClock.setTime("2026-12-11T12:00:00Z")
    const cookie = ((yield* admin.login).headers.get("set-cookie") ?? "").split(";")[0] ?? ""
    const response = yield* admin.call("/api/admin/pihps-status", { headers: { cookie } })
    const text = yield* Effect.promise(() => response.text())
    assert.notInclude(text, "secret-token")
    assert.notInclude(text, "internal.example")
    const body = JSON.parse(text) as Record<string, Record<string, unknown>>
    assert.strictEqual(body.lastAttempt?.reason, "unknown")
    assert.strictEqual(body.lastAttempt?.targetDate, null)
    assert.strictEqual(body.lastImport, null)
  }),
)

it.effect("an unreadable job table reports unavailable without breaking the session", () =>
  Effect.gen(function* () {
    const admin = yield* setup
    yield* TestClock.setTime("2026-12-11T12:00:00Z")
    const cookie = ((yield* admin.login).headers.get("set-cookie") ?? "").split(";")[0] ?? ""
    yield* Effect.sync(() => admin.fixture.sqlite.exec("DROP TABLE job_runs"))
    const response = yield* admin.call("/api/admin/pihps-status", { headers: { cookie } })
    assert.strictEqual(response.status, 200)
    const body = yield* json(response)
    assert.strictEqual((body.health as Record<string, unknown>).status, "unavailable")
    assert.strictEqual(body.lastAttempt, null)
    assert.strictEqual(body.unresolvedTradingDays, null)
    assert.strictEqual((yield* admin.call("/api/admin/session", { headers: { cookie } })).status, 204)
  }),
)
