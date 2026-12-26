import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { LaporanClientError, postDecisionResult } from "#/data/laporan-client.ts"
import type { DecideBody } from "#/data/laporan.ts"
import { handleRequest, workerLayer, type WorkerEnv } from "#/worker/index.ts"
import { sqliteFixture } from "#/worker/sqlite-test.ts"
import {
  bulkBody,
  bulkLock,
  createBulkRunner,
  retryTargets,
  runBulk,
  validRejectNote,
  type BulkPost,
  type BulkRunner,
} from "./admin-bulk.ts"

const scripted = (answers: Record<string, number | "changed" | "unchanged">) => {
  const bodies: DecideBody[] = []
  const post: BulkPost = (body) =>
    Effect.suspend((): ReturnType<BulkPost> => {
      bodies.push(body)
      const answer = answers[body.id] ?? "changed"
      if (answer === "changed") return Effect.succeed({ changed: true })
      if (answer === "unchanged") return Effect.succeed({ changed: false })
      return Effect.fail(new LaporanClientError({ status: answer }))
    })
  return { post, bodies }
}

it.effect("bulk approve sends each report's own evidence and reports every outcome separately", () =>
  Effect.gen(function* () {
    const { post, bodies } = scripted({ b: "unchanged", c: 409, d: 404, e: 500, f: 0 })
    const targets = [
      { id: "a", evidence: "receipt" as const },
      { id: "b", evidence: "none" as const },
      { id: "c", evidence: "board" as const },
      { id: "d", evidence: "none" as const },
      { id: "e", evidence: "none" as const },
      { id: "f", evidence: "board" as const },
    ]
    const run = yield* runBulk(targets, { kind: "approve" }, post)
    assert.deepStrictEqual(
      bodies.map((body) => (body.action === "approve" ? [body.id, body.evidence] : null)),
      targets.map((target) => [target.id, target.evidence]),
    )
    assert.deepStrictEqual(
      run.results.map((result) => result.outcome),
      ["approved", "unchanged", "conflict", "missing", "uncertain", "uncertain"],
    )
    assert.strictEqual(run.sessionExpired, false)
    assert.deepStrictEqual(
      retryTargets(run.results, targets).map((target) => target.id),
      ["e", "f"],
    )
  }),
)

it.effect("an expired session stops the batch and marks the rest as not processed", () =>
  Effect.gen(function* () {
    const { post, bodies } = scripted({ b: 401 })
    const targets = ["a", "b", "c", "d"].map((id) => ({ id, evidence: "none" as const }))
    const run = yield* runBulk(targets, { kind: "approve" }, post)
    assert.strictEqual(bodies.length, 2)
    assert.deepStrictEqual(
      run.results.map((result) => result.outcome),
      ["approved", "skipped", "skipped", "skipped"],
    )
    assert.strictEqual(run.sessionExpired, true)
    assert.deepStrictEqual(retryTargets(run.results, targets), [])
  }),
)

it.effect("bulk reject needs one shared reason and never sends evidence", () =>
  Effect.gen(function* () {
    assert.strictEqual(validRejectNote("   "), null)
    assert.strictEqual(validRejectNote("x".repeat(501)), null)
    assert.strictEqual(validRejectNote("  harga tidak wajar "), "harga tidak wajar")
    assert.deepStrictEqual(bulkBody({ id: "a", evidence: "receipt" }, { kind: "reject", note: "harga tidak wajar" }), {
      id: "a",
      action: "reject",
      note: "harga tidak wajar",
    })
    const { post, bodies } = scripted({})
    const run = yield* runBulk(
      [
        { id: "a", evidence: "receipt" },
        { id: "b", evidence: "board" },
      ],
      { kind: "reject", note: "harga tidak wajar" },
      post,
    )
    assert.deepStrictEqual(
      run.results.map((result) => result.outcome),
      ["rejected", "rejected"],
    )
    assert.ok(bodies.every((body) => body.action === "reject" && !("evidence" in body)))
  }),
)

const PASSWORD = "synthetic-password-for-tests"
const ORIGIN = "https://monitor.example"
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const passwordHash = Effect.promise(() => {
  const salt = new Uint8Array(16).fill(5)
  return crypto.subtle
    .importKey("raw", new TextEncoder().encode(PASSWORD), "PBKDF2", false, ["deriveBits"])
    .then((key) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256))
    .then((bits) => `pbkdf2-sha256$100000$${b64(salt)}$${b64(new Uint8Array(bits))}`)
})

it.effect("against the real Worker, stale reports are never overwritten or taken down by a bulk action", () =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    const insert = (id: string, status: string, evidence: string | null) =>
      Effect.sync(() =>
        fixture.sqlite
          .prepare(
            "INSERT INTO laporan_warga (id, commodity_id, outlet, price, place_code, seen_on, status, evidence, submitted_at, reviewed_at) VALUES (?, 'beras', 'pasar', 15000, '3171', '2026-12-12', ?, ?, '2026-12-12T02:00:00.000Z', ?)",
          )
          .run(id, status, evidence, status === "pending" ? null : "2026-12-12T05:00:00.000Z"),
      )
    const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      E = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    yield* insert(A, "pending", null)
    yield* insert(B, "pending", null)
    yield* insert(C, "pending", null)
    yield* insert(D, "reviewed", "receipt")
    yield* insert(E, "rejected", null)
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
    const call = (request: Request) => Effect.runPromise(handleRequest(request).pipe(Effect.provide(workerLayer(env))))
    const login = yield* Effect.promise(() =>
      call(
        new Request(`${ORIGIN}/api/admin/session`, {
          method: "POST",
          headers: { origin: ORIGIN, "content-type": "application/json" },
          body: JSON.stringify({ email: "pemilik@example.test", password: PASSWORD }),
        }),
      ),
    )
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
    // The browser adds the cookie and Origin; this stub does the same and routes into the Worker.
    const browserFetch: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers)
      headers.set("cookie", cookie)
      if (init?.method != null && init.method !== "GET") headers.set("origin", ORIGIN)
      return call(new Request(new URL(String(input), ORIGIN), { ...init, headers }))
    }
    const row = (id: string) =>
      fixture.sqlite.prepare("SELECT status, evidence, review_note FROM laporan_warga WHERE id = ?").get(id) as Record<
        string,
        unknown
      >
    const post: BulkPost = (body) => postDecisionResult(body, browserFetch)
    const approve = yield* runBulk(
      [
        { id: A, evidence: "receipt" },
        { id: B, evidence: "none" },
        { id: D, evidence: "board" },
        { id: E, evidence: "none" },
      ],
      { kind: "approve" },
      post,
    )
    assert.deepStrictEqual(
      approve.results.map((result) => result.outcome),
      ["approved", "approved", "unchanged", "conflict"],
    )
    assert.deepStrictEqual({ ...row(A) }, { status: "reviewed", evidence: "receipt", review_note: null })
    assert.deepStrictEqual({ ...row(B) }, { status: "reviewed", evidence: "none", review_note: null })
    assert.deepStrictEqual({ ...row(D) }, { status: "reviewed", evidence: "receipt", review_note: null })
    assert.strictEqual(row(E).status, "rejected")
    const reject = yield* runBulk(
      [
        { id: C, evidence: "none" },
        { id: D, evidence: "none" },
      ],
      { kind: "reject", note: "foto tidak jelas" },
      post,
    )
    assert.deepStrictEqual(
      reject.results.map((result) => result.outcome),
      ["rejected", "conflict"],
    )
    assert.deepStrictEqual({ ...row(C) }, { status: "rejected", evidence: null, review_note: "foto tidak jelas" })
    assert.deepStrictEqual({ ...row(D) }, { status: "reviewed", evidence: "receipt", review_note: null })
  }),
)

it.effect("a batch running or on screen holds its result for the session-ended view; nothing else does", () =>
  Effect.gen(function* () {
    const { post } = scripted({ b: 401 })
    const targets = ["a", "b", "c"].map((id) => ({ id, evidence: "none" as const }))
    const action = { kind: "approve" } as const
    const run = yield* runBulk(targets, action, post)
    assert.deepStrictEqual(bulkLock({ phase: "done", action, targets, run }), { locked: false, holdsResult: true })
    assert.deepStrictEqual(bulkLock({ phase: "running", action, targets }), { locked: true, holdsResult: true })
    assert.deepStrictEqual(bulkLock({ phase: "confirm", action, targets }), { locked: true, holdsResult: false })
    assert.deepStrictEqual(bulkLock({ phase: "idle" }), { locked: false, holdsResult: false })
  }),
)

it.effect(
  "when the session ends elsewhere mid-batch, the request in flight finishes and nothing after it is sent",
  () =>
    Effect.gen(function* () {
      const bodies: DecideBody[] = []
      let runner: BulkRunner | null = null
      runner = createBulkRunner((body) =>
        Effect.sync(() => {
          bodies.push(body)
          // The PIHPS refresh answers 401 while this first decision is still in flight.
          runner?.stop()
          return { changed: true }
        }),
      )
      const targets = ["a", "b", "c"].map((id) => ({ id, evidence: "none" as const }))
      const run = yield* runner.run({ kind: "approve" }, targets)
      assert.deepStrictEqual(
        bodies.map((body) => body.id),
        ["a"],
      )
      assert.deepStrictEqual(
        run?.results.map((result) => result.outcome),
        ["approved", "skipped", "skipped"],
      )
      assert.strictEqual(run?.sessionExpired, true)
      const snapshot = runner.getSnapshot()
      assert.strictEqual(snapshot.bulk.phase, "done")
      assert.strictEqual(snapshot.stopped, true)
      runner.set({ phase: "idle" })
      assert.strictEqual(runner.getSnapshot().bulk.phase, "done", "a stopped session's result cannot be dismissed")
      assert.strictEqual(
        yield* runner.run({ kind: "approve" }, targets),
        null,
        "no new batch starts after the session ended",
      )
      assert.strictEqual(bodies.length, 1)
    }),
)
