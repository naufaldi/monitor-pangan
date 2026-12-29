import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { DateTime, Duration, Effect, Layer, Runtime, TestClock } from "effect"
import { assert, it } from "@effect/vitest"
import { fetchReports, loadSelectedWindow, WindowCapacityError } from "#/data/laporan-client.ts"
import { adminAuthFromEnv, issueSession } from "./admin-auth.ts"
import { migrationStatements, type D1Database, type D1Prepared } from "./d1-store.ts"
import { handleLaporan, laporanHttpError, TurnstileRejected, type LaporanEdge } from "./laporan-http.ts"
import { LaporanEdge as EdgeTag } from "./laporan-http.ts"
import { laporanStoreLayer, type PhotoBucket, type StoredPhoto } from "./laporan-store.ts"
import { LAPORAN_STATEMENTS } from "./laporan-schema.ts"
import { PRESIGN_EXPIRES_SEC, presignPendingPut, SignError } from "./r2-sign.ts"

const SECRET = "0123456789abcdef0123456789abcdef"
const adminAuth = adminAuthFromEnv({
  ADMIN_EMAIL: "pemilik@example.test",
  ADMIN_PASSWORD_HASH: `pbkdf2-sha256$100000$${btoa("s".repeat(16))}$${btoa("h".repeat(32))}`,
  ADMIN_SESSION_SECRET: SECRET,
})

const sqliteD1 = (db: DatabaseSync): D1Database => ({
  prepare(sql: string): D1Prepared {
    const statement = db.prepare(sql)
    let bound: unknown[] = []
    const prepared: D1Prepared = {
      bind(...values: unknown[]) {
        bound = values
        return prepared
      },
      all<T>() {
        const results = statement.all(...(bound as never[])) as T[]
        return Promise.resolve({ results })
      },
      run() {
        const info = statement.run(...(bound as never[]))
        return Promise.resolve({ meta: { changes: Number(info.changes) } })
      },
    }
    return prepared
  },
  batch(statements) {
    return Promise.all(statements.map((statement) => statement.run()))
  },
  exec(sql: string) {
    db.exec(sql)
    return Promise.resolve()
  },
})

const memoryBucket = (beforeGet: () => Promise<void>) => {
  const objects = new Map<string, Uint8Array>()
  const puts: string[] = []
  const gets: string[] = []
  const bucket: PhotoBucket = {
    get(key) {
      gets.push(key)
      return beforeGet().then(() => {
        const bytes = objects.get(key)
        if (bytes == null) return null
        const body: StoredPhoto = { body: bytes.slice() }
        return body
      })
    },
    put(key, value) {
      puts.push(key)
      if (value instanceof Uint8Array) {
        objects.set(key, value.slice())
        return Promise.resolve()
      }
      if (value instanceof ArrayBuffer) {
        objects.set(key, new Uint8Array(value))
        return Promise.resolve()
      }
      return new Response(value).arrayBuffer().then((buffer) => {
        objects.set(key, new Uint8Array(buffer))
      })
    },
    delete(key) {
      objects.delete(key)
      return Promise.resolve()
    },
  }
  return { bucket, objects, puts, gets }
}

const harness = (
  presign: boolean | "fail",
  legacy = false,
  beforeGet: () => Promise<void> = () => Promise.resolve(),
) => {
  const raw = new DatabaseSync(":memory:")
  for (const statement of migrationStatements())
    raw.exec(legacy ? statement.replace(",\n  receipt_token_hash TEXT", "") : statement)
  const photos = memoryBucket(beforeGet)
  const edge: LaporanEdge["Type"] = {
    siteKey: "site-key",
    verify: (token) => (token === "ok" ? Effect.void : Effect.fail(new TurnstileRejected())),
    presign:
      presign === "fail"
        ? () => Effect.fail(new SignError({ message: "sign" }))
        : presign
          ? (id, nowMs, expiresSec) =>
              Effect.succeed(
                `https://acct.r2.cloudflarestorage.com/monitor-pangan-laporan/pending/${id}.jpg?X-Amz-Expires=${expiresSec}&X-Amz-Date=${nowMs}`,
              )
          : null,
  }
  const layer = Layer.mergeAll(laporanStoreLayer(sqliteD1(raw), photos.bucket), Layer.succeed(EdgeTag, edge), adminAuth)
  const call = (request: Request) =>
    handleLaporan(request).pipe(
      Effect.provide(layer),
      Effect.catchAll((error) => {
        const response = laporanHttpError(error)
        if (response != null) return Effect.succeed(response)
        return Effect.die(error)
      }),
      Effect.flatMap((response) =>
        response == null ? Effect.die("laporan route returned null") : Effect.succeed(response),
      ),
    )
  const count = (table: string) => Number((raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)
  const cell = (sql: string, ...values: unknown[]) =>
    raw.prepare(sql).get(...(values as never[])) as Record<string, unknown>
  return { raw, photos, call, count, cell }
}

const bodyOf = (response: Response) =>
  Effect.tryPromise({
    try: () => response.json() as Promise<Record<string, unknown>>,
    catch: (cause) => cause,
  })

const submitBody = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  commodityId: "beras",
  outlet: "pasar",
  price: 16000,
  placeCode: "3273",
  alias: null,
  photo: false,
  turnstileToken: "ok",
  seen_on: "1999-01-01",
  ...patch,
})

const post = (origin: ReturnType<typeof harness>, id: string, patch?: Record<string, unknown>) =>
  origin.call(
    new Request("https://monitor.naufaldi.com/api/laporan", {
      method: "POST",
      body: JSON.stringify(submitBody(id, patch)),
    }),
  )

const ADMIN_ORIGIN = "https://monitor.naufaldi.com"
/** A signed admin session cookie plus the same-origin header browsers send on writes. */
const auth = () =>
  issueSession().pipe(
    Effect.provide(adminAuth),
    Effect.orDie,
    Effect.map((value) => ({ cookie: `mp_admin=${value}`, origin: ADMIN_ORIGIN })),
  )
const forgedAuth = () => ({
  cookie: "mp_admin=v1.9999999999999.00000000000000000000000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  origin: ADMIN_ORIGIN,
})

const receipt = (origin: ReturnType<typeof harness>, id: string, token?: string) =>
  origin.call(
    new Request(`https://monitor.naufaldi.com/api/laporan/status?id=${id}`, {
      headers: token == null ? {} : { "x-report-receipt": token },
    }),
  )

it.effect("new private receipts follow persisted decisions without leaking report details", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const id = crypto.randomUUID()
    const submitted = yield* bodyOf(yield* post(origin, id, { alias: "private-alias", photo: true }))
    const token = String(submitted.receiptToken)
    assert.match(token, /^[0-9a-f]{64}$/)
    const stored = origin.cell("SELECT receipt_token_hash FROM laporan_warga WHERE id = ?", id)
    assert.match(String(stored.receipt_token_hash), /^[0-9a-f]{64}$/)
    assert.notStrictEqual(stored.receipt_token_hash, token)
    for (const [action, status] of [
      [null, "pending"],
      ["approve", "reviewed"],
      ["takedown", "rejected"],
    ] as const) {
      if (action != null) {
        const decision = yield* origin.call(
          new Request("https://monitor.naufaldi.com/api/admin/decide", {
            method: "POST",
            headers: yield* auth(),
            body: JSON.stringify(
              action === "approve" ? { id, action, evidence: "none" } : { id, action, note: "private-internal-note" },
            ),
          }),
        )
        assert.strictEqual(decision.status, 200)
      }
      const photoReads = origin.photos.gets.length
      const response = yield* receipt(origin, id, token)
      assert.strictEqual(origin.photos.gets.length, photoReads)
      assert.strictEqual(response.status, 200)
      assert.ok(response.headers.get("cache-control")?.includes("no-store"))
      const payload = yield* bodyOf(response)
      assert.deepStrictEqual(payload, { status })
      const serialized = JSON.stringify(payload)
      for (const secret of [token, "private-alias", "private-internal-note", "pending/", "decided/", SECRET])
        assert.ok(!serialized.includes(secret))
    }
    assert.strictEqual(
      (yield* origin.call(
        new Request(`https://monitor.naufaldi.com/foto/${id}`, { headers: { "x-report-receipt": token } }),
      )).status,
      404,
    )
    assert.strictEqual(
      (yield* origin.call(
        new Request(`https://monitor.naufaldi.com/api/admin/foto/${id}`, { headers: { "x-report-receipt": token } }),
      )).status,
      401,
    )
  }),
)

it.effect("wrong, missing, old-row and unknown-id receipts have the same generic denial", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    const id = crypto.randomUUID()
    const submitted = yield* bodyOf(yield* post(origin, id))
    const token = String(submitted.receiptToken)
    const responses = [
      yield* receipt(origin, id),
      yield* receipt(origin, id, "0".repeat(64)),
      yield* receipt(origin, crypto.randomUUID(), token),
    ]
    origin.raw.prepare("UPDATE laporan_warga SET receipt_token_hash = NULL WHERE id = ?").run(id)
    responses.push(yield* receipt(origin, id, token))
    for (const response of responses) {
      assert.strictEqual(response.status, 404)
      assert.deepStrictEqual(yield* bodyOf(response), { error: "receipt_unavailable" })
      assert.ok(response.headers.get("cache-control")?.includes("no-store"))
    }
  }),
)

it.effect("submission retries cannot replace or disclose the existing receipt secret", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    const id = crypto.randomUUID()
    const first = yield* bodyOf(yield* post(origin, id))
    const token = String(first.receiptToken)
    yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "approve", evidence: "none" }),
      }),
    )
    const stored = origin.cell("SELECT receipt_token_hash, price FROM laporan_warga WHERE id = ?", id)
    const second = yield* bodyOf(yield* post(origin, id, { price: 90000 }))
    assert.strictEqual(second.receiptToken, null)
    assert.strictEqual(second.status, "pending", "submission replay must not disclose persisted moderation status")
    assert.deepStrictEqual(origin.cell("SELECT receipt_token_hash, price FROM laporan_warga WHERE id = ?", id), stored)
    assert.strictEqual(origin.count("laporan_warga"), 1)
    assert.deepStrictEqual(yield* bodyOf(yield* receipt(origin, id, token)), { status: "reviewed" })
    assert.strictEqual(
      (yield* origin.call(new Request(`https://monitor.naufaldi.com/api/laporan/status?id=${id}&token=${token}`)))
        .status,
      404,
    )
  }),
)

it.effect("cold migration adds a nullable receipt column without granting old reports access", () =>
  Effect.gen(function* () {
    const origin = harness(false, true)
    const id = crypto.randomUUID()
    origin.raw
      .prepare(`INSERT INTO laporan_warga (id, commodity_id, outlet, price, place_code, seen_on, alias, status, submitted_at)
    VALUES (?, 'beras', 'pasar', 16000, '3273', '2026-10-23', 'existing-alias', 'pending', '2026-10-23T00:00:00Z')`)
      .run(id)
    const denied = yield* receipt(origin, id, "a".repeat(64))
    assert.strictEqual(denied.status, 404)
    const saved = yield* bodyOf(yield* post(origin, id))
    assert.strictEqual(saved.receiptToken, null)
    assert.deepStrictEqual(
      origin.cell("SELECT price, alias, status, receipt_token_hash FROM laporan_warga WHERE id = ?", id),
      Object.assign(Object.create(null), {
        price: 16000,
        alias: "existing-alias",
        status: "pending",
        receipt_token_hash: null,
      }),
    )
    const fresh = yield* bodyOf(yield* post(origin, crypto.randomUUID()))
    assert.match(String(fresh.receiptToken), /^[0-9a-f]{64}$/)
  }),
)

it.effect("concurrent same-id retries issue at most one usable capability", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    const id = crypto.randomUUID()
    const results = yield* Effect.all(
      [post(origin, id).pipe(Effect.flatMap(bodyOf)), post(origin, id).pipe(Effect.flatMap(bodyOf))],
      { concurrency: 2 },
    )
    const issued = results.filter((result) => result.receiptToken != null)
    assert.strictEqual(issued.length, 1)
    assert.strictEqual(origin.count("laporan_warga"), 1)
    assert.strictEqual((yield* receipt(origin, id, String(issued[0]!.receiptToken))).status, 200)
  }),
)

it.effect("schema.sql and the worker migration share the laporan_warga statements", () =>
  Effect.sync(() => {
    const file = readFileSync("db/schema.sql", "utf8")
    const migrated = migrationStatements()
    for (const statement of LAPORAN_STATEMENTS) {
      assert.ok(file.includes(statement))
      assert.ok(migrated.includes(statement))
    }
    const lifecycle = JSON.parse(readFileSync("r2-lifecycle.json", "utf8")) as {
      rules: Array<{ conditions: { prefix: string }; deleteObjectsTransition: { condition: { maxAge: number } } }>
    }
    assert.deepStrictEqual(
      lifecycle.rules.map((rule) => [rule.conditions.prefix, rule.deleteObjectsTransition.condition.maxAge]),
      [
        ["decided/", 2592000],
        ["pending/", 2592000],
      ],
    )
  }),
)

it.effect("a bad turnstile token or a bad field inserts nothing", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const rejected = yield* post(origin, "11111111-1111-4111-8111-111111111111", { turnstileToken: "bad" })
    assert.strictEqual(rejected.status, 400)
    assert.strictEqual(origin.count("laporan_warga"), 0)
    const cases = [
      { outlet: "minimarket" },
      { price: 50 },
      { price: 1_000_001 },
      { placeCode: "0000" },
      { commodityId: "kopi" },
      { alias: "x".repeat(41) },
      { alias: "lihat https://evil.example" },
    ]
    for (const patch of cases) {
      const response = yield* post(origin, "22222222-2222-4222-8222-222222222222", patch)
      assert.strictEqual(response.status, 400)
    }
    assert.strictEqual(origin.count("laporan_warga"), 0)
    assert.strictEqual(origin.count("prices_daily"), 0)
  }),
)

it.effect("seen_on is the Jakarta civil date and a repeated id inserts one row", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-07T17:30:00.000Z"))
    const id = "33333333-3333-4333-8333-333333333333"
    const pricesBefore = origin.count("prices_daily")
    const first = yield* post(origin, id, { photo: true })
    const again = yield* post(origin, id, { photo: true, price: 99999 })
    assert.strictEqual(first.status, 200)
    assert.strictEqual(again.status, 200)
    assert.strictEqual(origin.count("laporan_warga"), 1)
    assert.strictEqual(origin.count("prices_daily"), pricesBefore)
    const row = origin.cell("SELECT seen_on, price, photo_key, status FROM laporan_warga WHERE id = ?", id)
    assert.strictEqual(row.seen_on, "2026-10-08")
    assert.strictEqual(row.price, 16000)
    assert.strictEqual(row.status, "pending")
    assert.strictEqual(row.photo_key, `pending/${id}.jpg`)
    const payload = yield* bodyOf(first)
    const uploadUrl = String(payload.uploadUrl)
    assert.ok(uploadUrl.includes(`pending/${id}.jpg`))
    assert.ok(uploadUrl.includes(`X-Amz-Expires=${PRESIGN_EXPIRES_SEC}`))
    assert.ok(PRESIGN_EXPIRES_SEC <= 600)
  }),
)

it.effect("the public payload is reviewed rows only and admin calls need the secret", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T01:00:00.000Z"))
    const pendingId = "44444444-4444-4444-8444-444444444444"
    const reviewedId = "55555555-5555-4555-8555-555555555555"
    const rejectedId = "66666666-6666-4666-8666-666666666666"
    yield* post(origin, pendingId)
    yield* post(origin, reviewedId, { placeCode: "3274", price: 13000 })
    yield* post(origin, rejectedId, { outlet: "ritel", placeCode: "3275", price: 18000 })
    const locked = yield* origin.call(new Request("https://monitor.naufaldi.com/api/admin/queue"))
    assert.strictEqual(locked.status, 401)
    const wrong = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/queue", { headers: forgedAuth() }),
    )
    assert.strictEqual(wrong.status, 401)
    const approve = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id: reviewedId, action: "approve", evidence: "board" }),
      }),
    )
    assert.strictEqual(approve.status, 200)
    const reject = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id: rejectedId, action: "reject", note: "bukan harga" }),
      }),
    )
    assert.strictEqual(reject.status, 200)
    const listed = yield* origin.call(new Request("https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=1"))
    assert.strictEqual(listed.status, 200)
    const payload = yield* bodyOf(listed)
    const rows = payload.rows as Array<Record<string, unknown>>
    assert.strictEqual(rows.length, 1)
    assert.strictEqual(rows[0]?.id, reviewedId)
    assert.strictEqual(rows[0]?.outlet, "pasar")
    assert.strictEqual("status" in (rows[0] ?? {}), false)
    assert.strictEqual("reviewNote" in (rows[0] ?? {}), false)
    assert.strictEqual("photoKey" in (rows[0] ?? {}), false)
    const ritel = yield* origin.call(new Request("https://monitor.naufaldi.com/api/laporan?outlet=ritel&window=1"))
    const ritelRows = (yield* bodyOf(ritel)).rows as unknown[]
    assert.strictEqual(ritelRows.length, 0)
    const foto = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${pendingId}`))
    assert.strictEqual(foto.status, 404)
    assert.strictEqual(origin.photos.gets.includes(`pending/${pendingId}.jpg`), false)
  }),
)

it.effect("approve moves the object, a repeat is a no-op, and a bad transition is 409", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const id = "77777777-7777-4777-8777-777777777777"
    yield* post(origin, id, { photo: true })
    origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([1, 2, 3]))
    const approve = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "approve", evidence: "receipt" }),
      }),
    )
    assert.strictEqual(approve.status, 200)
    const row = origin.cell("SELECT status, evidence, reviewed_at, photo_key FROM laporan_warga WHERE id = ?", id)
    assert.strictEqual(row.status, "reviewed")
    assert.strictEqual(row.evidence, "receipt")
    assert.strictEqual(row.photo_key, `decided/${id}.jpg`)
    assert.strictEqual(typeof row.reviewed_at, "string")
    assert.strictEqual(origin.photos.objects.has(`pending/${id}.jpg`), false)
    assert.deepStrictEqual([...(origin.photos.objects.get(`decided/${id}.jpg`) ?? [])], [1, 2, 3])
    const putsAfter = origin.photos.puts.length
    const again = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "approve", evidence: "none" }),
      }),
    )
    assert.strictEqual(again.status, 200)
    const same = origin.cell("SELECT evidence, reviewed_at FROM laporan_warga WHERE id = ?", id)
    assert.strictEqual(same.evidence, "receipt")
    assert.strictEqual(same.reviewed_at, row.reviewed_at)
    assert.strictEqual(origin.photos.puts.length, putsAfter)
    const conflict = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "reject", note: "salah" }),
      }),
    )
    assert.strictEqual(conflict.status, 409)
    assert.strictEqual(origin.cell("SELECT status FROM laporan_warga WHERE id = ?", id).status, "reviewed")
    const foto = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))
    assert.strictEqual(foto.status, 200)
    assert.strictEqual(foto.headers.get("cache-control"), "public, max-age=600")
    const bytes = yield* Effect.tryPromise({
      try: () => foto.arrayBuffer(),
      catch: (cause) => cause,
    })
    assert.deepStrictEqual([...new Uint8Array(bytes)], [1, 2, 3])
  }),
)

it.effect("a failed decision write leaves the pending photo available for retry", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const id = "77777777-7777-4777-8777-777777777777"
    yield* post(origin, id, { photo: true })
    origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([1, 2, 3]))
    const headers = yield* auth()
    const approve = () =>
      origin.call(
        new Request("https://monitor.naufaldi.com/api/admin/decide", {
          method: "POST",
          headers,
          body: JSON.stringify({ id, action: "approve", evidence: "receipt" }),
        }),
      )

    origin.raw.exec(
      "CREATE TRIGGER fail_review BEFORE UPDATE OF reviewed_at ON laporan_warga BEGIN SELECT RAISE(ABORT, 'write failed'); END;",
    )
    assert.strictEqual((yield* approve()).status, 500)
    assert.strictEqual(origin.cell("SELECT status FROM laporan_warga WHERE id = ?", id).status, "pending")
    assert.deepStrictEqual([...(origin.photos.objects.get(`pending/${id}.jpg`) ?? [])], [1, 2, 3])

    origin.raw.exec("DROP TRIGGER fail_review;")
    assert.strictEqual((yield* approve()).status, 200)
    const photo = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))
    assert.strictEqual(photo.status, 200)
    assert.deepStrictEqual([...(yield* Effect.promise(() => photo.bytes()))], [1, 2, 3])
  }),
)

it.effect("a missing pending object still decides and clears the photo key", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const id = "88888888-8888-4888-8888-888888888888"
    yield* post(origin, id, { photo: true })
    const response = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "reject", note: "foto hilang" }),
      }),
    )
    assert.strictEqual(response.status, 200)
    const row = origin.cell("SELECT status, photo_key, review_note FROM laporan_warga WHERE id = ?", id)
    assert.strictEqual(row.status, "rejected")
    assert.strictEqual(row.photo_key, null)
    assert.strictEqual(row.review_note, "foto hilang")
  }),
)

it.effect("takedown rejects the row, rewrites the object, and hides the photo", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const id = "99999999-9999-4999-8999-999999999999"
    yield* post(origin, id, { photo: true })
    origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([9]))
    yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "approve", evidence: "board" }),
      }),
    )
    const puts = origin.photos.puts.length
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T05:00:00.000Z"))
    const takedown = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "takedown", note: "tarik" }),
      }),
    )
    assert.strictEqual(takedown.status, 200)
    const row = origin.cell("SELECT status, review_note, reviewed_at FROM laporan_warga WHERE id = ?", id)
    assert.strictEqual(row.status, "rejected")
    assert.strictEqual(row.review_note, "tarik")
    assert.strictEqual(row.reviewed_at, "2026-10-08T05:00:00.000Z")
    assert.ok(origin.photos.puts.length > puts)
    assert.strictEqual(origin.photos.puts[origin.photos.puts.length - 1], `decided/${id}.jpg`)
    const listed = yield* origin.call(new Request("https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=1"))
    assert.strictEqual(((yield* bodyOf(listed)).rows as unknown[]).length, 0)
    const foto = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))
    assert.strictEqual(foto.status, 404)
    const repeat = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "takedown", note: "lagi" }),
      }),
    )
    assert.strictEqual(repeat.status, 200)
    assert.strictEqual(origin.cell("SELECT review_note FROM laporan_warga WHERE id = ?", id).review_note, "tarik")
  }),
)

it.effect("the queue is oldest first and names a missing PIHPS hint", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T01:00:00.000Z"))
    const older = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    const newer = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    yield* post(origin, older, { commodityId: "cabai-merah", price: 40000 })
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T02:00:00.000Z"))
    yield* post(origin, newer)
    origin.raw.exec(
      "INSERT INTO prices_daily (date, commodity_id, region_code, level, price, source_id) VALUES ('2026-10-08', 'beras', '32', 'eceran', 14000, 'pihps')",
    )
    const response = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/queue", { headers: yield* auth() }),
    )
    const items = (yield* bodyOf(response)).items as Array<Record<string, unknown>>
    assert.strictEqual(items[0]?.id, older)
    assert.strictEqual(items[0]?.pihpsPrice, null)
    assert.strictEqual(items[1]?.id, newer)
    assert.strictEqual(items[1]?.pihpsPrice, 14000)
  }),
)

it.effect("the selected window replaces the first list request without losing hidden rows' cursors", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const run = Runtime.runPromise(yield* Effect.runtime<never>())
    for (const total of [0, 20, 21, 100, 101, 2000, 2001]) {
      const origin = harness(false)
      const insert = origin.raw.prepare(`INSERT INTO laporan_warga
        (id, commodity_id, outlet, price, place_code, seen_on, status, evidence, submitted_at)
        VALUES (?, 'beras', 'ritel', 15000, '1101', '2026-10-08', 'reviewed', ?, '2026-10-08')`)
      for (let rank = 1; rank <= total; rank++) {
        insert.run(String(10000 - rank), rank === 20 || (total === 100 && rank === 21) ? null : "none")
      }
      const urls: string[] = []
      const fetcher: typeof fetch = (url) => {
        urls.push(String(url))
        return run(origin.call(new Request(new URL(String(url), ADMIN_ORIGIN))))
      }
      const selected = loadSelectedWindow("ritel", "beras", fetcher)
      if (total > 2000) {
        assert.instanceOf(yield* Effect.flip(selected), WindowCapacityError)
        assert.strictEqual(urls.length, 20)
        continue
      }
      const { rows, listed } = yield* selected
      assert.strictEqual(urls.length, Math.max(1, Math.ceil(total / 100)))
      assert.strictEqual(rows.length, total - Number(total >= 20) - Number(total === 100))
      const legacy = yield* fetchReports(
        { outlet: "ritel", commodityId: "beras", cursor: null, windowOnly: true, limit: 20 },
        fetcher,
      )
      assert.deepStrictEqual(listed.rows, legacy.rows)
      assert.strictEqual(listed.nextCursor, legacy.nextCursor)
      assert.strictEqual(listed.resumeCursor, legacy.resumeCursor)
    }
  }),
)

it.effect("hasPhoto flips off after 30 days and older pages stay reachable", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const oldId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    const newId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-08-01T03:00:00.000Z"))
    yield* post(origin, oldId, { photo: true, price: 12000 })
    origin.photos.objects.set(`pending/${oldId}.jpg`, Uint8Array.from([4]))
    yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id: oldId, action: "approve", evidence: "receipt" }),
      }),
    )
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    yield* post(origin, newId, { price: 15000, placeCode: "3275" })
    yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id: newId, action: "approve", evidence: "none" }),
      }),
    )
    const windowed = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=1&limit=1"),
    )
    const page = yield* bodyOf(windowed)
    const rows = page.rows as Array<Record<string, unknown>>
    assert.strictEqual(rows.length, 1)
    assert.strictEqual(rows[0]?.id, newId)
    assert.strictEqual(rows[0]?.hasPhoto, false)
    assert.strictEqual(page.nextCursor, null)
    const next = String(page.resumeCursor ?? "")
    assert.ok(next.length > 0)
    const older = yield* origin.call(
      new Request(
        `https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=0&limit=1&cursor=${encodeURIComponent(next)}`,
      ),
    )
    const olderRows = (yield* bodyOf(older)).rows as Array<Record<string, unknown>>
    assert.strictEqual(olderRows[0]?.id, oldId)
    assert.strictEqual(olderRows[0]?.hasPhoto, false)
    assert.strictEqual(olderRows[0]?.evidence, "receipt")
  }),
)

it.effect("a signing failure keeps the pending row and omits the upload url", () =>
  Effect.gen(function* () {
    const origin = harness("fail")
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const id = "ffffffff-ffff-4fff-8fff-ffffffffffff"
    const response = yield* post(origin, id, { photo: true })
    assert.strictEqual(response.status, 200)
    const body = yield* bodyOf(response)
    assert.strictEqual(body.id, id)
    assert.strictEqual(body.uploadUrl, null)
    assert.strictEqual(origin.count("laporan_warga"), 1)
    assert.strictEqual(origin.count("prices_daily"), 0)
    assert.strictEqual(origin.cell("SELECT status, photo_key FROM laporan_warga WHERE id = ?", id).status, "pending")
  }),
)

it.effect("a photo submit without signing credentials inserts nothing", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const response = yield* post(origin, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", { photo: true })
    assert.strictEqual(response.status, 503)
    assert.strictEqual(origin.count("laporan_warga"), 0)
  }),
)

it.effect("reviewed history filters accepted and rejected decisions with their notes", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T01:00:00.000Z"))
    const acceptedId = "88888888-8888-4888-8888-888888888881"
    const rejectedId = "88888888-8888-4888-8888-888888888882"
    const withdrawnId = "88888888-8888-4888-8888-888888888883"
    for (const id of [acceptedId, rejectedId, withdrawnId]) yield* post(origin, id)
    const headers = yield* auth()
    const decide = (body: Record<string, unknown>) =>
      origin.call(
        new Request("https://monitor.naufaldi.com/api/admin/decide", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      )
    yield* decide({ id: acceptedId, action: "approve", evidence: "receipt" })
    yield* decide({ id: withdrawnId, action: "approve", evidence: "board" })
    yield* TestClock.adjust("1 hour")
    yield* decide({ id: rejectedId, action: "reject", note: "foto tidak jelas" })
    yield* decide({ id: withdrawnId, action: "takedown", note: "harga salah ketik" })
    const page = (query: string) =>
      origin.call(new Request(`https://monitor.naufaldi.com/api/admin/reviewed${query}`, { headers }))
    const ids = (body: Record<string, unknown>) => (body.rows as Array<Record<string, unknown>>).map((row) => row.id)
    assert.deepStrictEqual(ids(yield* bodyOf(yield* page(""))), [acceptedId])
    assert.deepStrictEqual(ids(yield* bodyOf(yield* page("?status=reviewed"))), [acceptedId])
    const rejected = yield* bodyOf(yield* page("?status=rejected"))
    assert.deepStrictEqual([...ids(rejected)].sort(), [rejectedId, withdrawnId].sort())
    const notes = (rejected.rows as Array<Record<string, unknown>>).map((row) => row.reviewNote).sort()
    assert.deepStrictEqual(notes, ["foto tidak jelas", "harga salah ketik"])
    for (const row of rejected.rows as Array<Record<string, unknown>>)
      assert.strictEqual(row.reviewedAt, "2026-10-08T02:00:00.000Z")
    assert.strictEqual((yield* page("?status=pending")).status, 400)
  }),
)

it.effect("history cursors only continue the decision filter that issued them", () =>
  Effect.gen(function* () {
    const origin = harness(false)
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T01:00:00.000Z"))
    const headers = yield* auth()
    const decide = (body: Record<string, unknown>) =>
      origin.call(
        new Request("https://monitor.naufaldi.com/api/admin/decide", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      )
    for (let index = 0; index < 21; index++) {
      const id = `99999999-9999-4999-8999-${String(index).padStart(12, "0")}`
      yield* post(origin, id)
      yield* TestClock.adjust("1 minute")
      yield* decide({ id, action: "approve", evidence: "none" })
    }
    const rejectedIds = ["99999999-9999-4999-8999-100000000001", "99999999-9999-4999-8999-100000000002"]
    for (const id of rejectedIds) {
      yield* post(origin, id)
      yield* TestClock.adjust("1 minute")
      yield* decide({ id, action: "reject", note: "contoh" })
    }
    const page = (query: string) =>
      origin.call(new Request(`https://monitor.naufaldi.com/api/admin/reviewed${query}`, { headers }))
    const accepted = yield* bodyOf(yield* page("?status=reviewed"))
    const cursor = String(accepted.nextCursor)
    assert.notStrictEqual(accepted.nextCursor, null)
    assert.strictEqual((yield* page(`?status=rejected&cursor=${encodeURIComponent(cursor)}`)).status, 400)
    const older = yield* page(`?status=reviewed&cursor=${encodeURIComponent(cursor)}`)
    assert.strictEqual(older.status, 200)
    assert.strictEqual(((yield* bodyOf(older)).rows as unknown[]).length, 1)
    const rejected = yield* bodyOf(yield* page("?status=rejected"))
    assert.strictEqual((rejected.rows as unknown[]).length, 2)
  }),
)

it.effect("an approved photo is served until 30 days after review and never after, even while R2 still holds it", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const id = "12121212-1212-4121-8121-121212121212"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    yield* post(origin, id, { photo: true })
    origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([5, 6]))
    const approve = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id, action: "approve", evidence: "receipt" }),
      }),
    )
    assert.strictEqual(approve.status, 200)
    const publicPhoto = () => origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))
    const adminPhoto = () =>
      Effect.gen(function* () {
        return yield* origin.call(
          new Request(`https://monitor.naufaldi.com/api/admin/foto/${id}`, { headers: yield* auth() }),
        )
      })
    const listed = () =>
      Effect.gen(function* () {
        const page = yield* bodyOf(
          yield* origin.call(new Request("https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=0")),
        )
        return (page.rows as Array<Record<string, unknown>>).find((row) => row.id === id)
      })

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:00:00.000Z"))
    const hourBefore = yield* publicPhoto()
    assert.strictEqual(hourBefore.status, 200)
    assert.strictEqual(hourBefore.headers.get("cache-control"), "public, max-age=600")

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const lastSecond = yield* publicPhoto()
    assert.strictEqual(lastSecond.status, 200)
    assert.strictEqual(lastSecond.headers.get("cache-control"), "public, max-age=1")
    assert.deepStrictEqual([...(yield* Effect.promise(() => lastSecond.bytes()))], [5, 6])
    const adminLastSecond = yield* adminPhoto()
    assert.strictEqual(adminLastSecond.status, 200)
    assert.strictEqual(adminLastSecond.headers.get("cache-control"), "private, no-store")
    assert.deepStrictEqual([...(yield* Effect.promise(() => adminLastSecond.bytes()))], [5, 6])
    assert.strictEqual((yield* listed())?.hasPhoto, true)

    for (const at of ["2026-11-07T03:00:00.000Z", "2026-11-08T03:00:00.000Z"]) {
      yield* TestClock.setTime(DateTime.unsafeMake(at))
      const reads = origin.photos.gets.length
      const expired = yield* publicPhoto()
      assert.strictEqual(expired.status, 404)
      assert.deepStrictEqual(yield* bodyOf(expired), { error: "missing" })
      const adminExpired = yield* adminPhoto()
      assert.strictEqual(adminExpired.status, 404)
      assert.strictEqual(origin.photos.gets.length, reads)
      assert.strictEqual((yield* listed())?.hasPhoto, false)
    }

    assert.deepStrictEqual([...(origin.photos.objects.get(`decided/${id}.jpg`) ?? [])], [5, 6])
    const row = origin.cell("SELECT status, evidence, photo_key, reviewed_at FROM laporan_warga WHERE id = ?", id)
    assert.deepStrictEqual(
      { ...row },
      {
        status: "reviewed",
        evidence: "receipt",
        photo_key: `decided/${id}.jpg`,
        reviewed_at: "2026-10-08T03:00:00.000Z",
      },
    )
    const unsigned = yield* origin.call(new Request(`https://monitor.naufaldi.com/api/admin/foto/${id}`))
    assert.strictEqual(unsigned.status, 401)
  }),
)

it.effect("a takedown never brings back an expired or missing photo", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const expiredId = "56565656-5656-4565-8565-565656565656"
    const goneId = "78787878-7878-4787-8787-787878787878"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    for (const id of [expiredId, goneId]) {
      yield* post(origin, id, { photo: true })
      origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([8]))
      const approve = yield* origin.call(
        new Request("https://monitor.naufaldi.com/api/admin/decide", {
          method: "POST",
          headers: yield* auth(),
          body: JSON.stringify({ id, action: "approve", evidence: "board" }),
        }),
      )
      assert.strictEqual(approve.status, 200)
    }
    origin.photos.objects.delete(`decided/${goneId}.jpg`)
    const takedown = (id: string) =>
      Effect.gen(function* () {
        return yield* origin.call(
          new Request("https://monitor.naufaldi.com/api/admin/decide", {
            method: "POST",
            headers: yield* auth(),
            body: JSON.stringify({ id, action: "takedown", note: "tarik" }),
          }),
        )
      })
    const history = () =>
      Effect.gen(function* () {
        const page = yield* bodyOf(
          yield* origin.call(
            new Request("https://monitor.naufaldi.com/api/admin/reviewed?status=rejected", { headers: yield* auth() }),
          ),
        )
        return page.rows as Array<Record<string, unknown>>
      })

    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-20T03:00:00.000Z"))
    assert.strictEqual((yield* takedown(goneId)).status, 200)

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T04:00:00.000Z"))
    const puts = origin.photos.puts.length
    assert.strictEqual((yield* takedown(expiredId)).status, 200)
    assert.strictEqual(origin.photos.puts.length, puts)
    const adminRead = yield* origin.call(
      new Request(`https://monitor.naufaldi.com/api/admin/foto/${expiredId}`, { headers: yield* auth() }),
    )
    assert.strictEqual(adminRead.status, 404)

    const rows = yield* history()
    for (const id of [expiredId, goneId]) {
      const row = rows.find((item) => item.id === id)
      assert.strictEqual(row?.status, "rejected")
      assert.strictEqual(row?.reviewNote, "tarik")
      assert.strictEqual(row?.evidence, "board")
      assert.strictEqual(row?.hasPhoto, false)
    }
  }),
)

it.effect("a slow photo read that crosses the cutoff is not served or rewritten", () =>
  Effect.gen(function* () {
    const runtime = yield* Effect.runtime<never>()
    let readDelayMs = 0
    const origin = harness(true, false, () =>
      readDelayMs === 0
        ? Promise.resolve()
        : Runtime.runPromise(runtime)(TestClock.adjust(Duration.millis(readDelayMs))),
    )
    const servedId = "9a9a9a9a-9a9a-49a9-89a9-9a9a9a9a9a9a"
    const takenDownId = "9b9b9b9b-9b9b-49b9-89b9-9b9b9b9b9b9b"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    for (const id of [servedId, takenDownId]) {
      yield* post(origin, id, { photo: true })
      origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([3]))
      const approve = yield* origin.call(
        new Request("https://monitor.naufaldi.com/api/admin/decide", {
          method: "POST",
          headers: yield* auth(),
          body: JSON.stringify({ id, action: "approve", evidence: "none" }),
        }),
      )
      assert.strictEqual(approve.status, 200)
    }

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.500Z"))
    const subsecond = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${servedId}`))
    assert.strictEqual(subsecond.status, 200)
    assert.strictEqual(subsecond.headers.get("cache-control"), "public, max-age=0")

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    readDelayMs = 1200
    const slowPublic = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${servedId}`))
    assert.strictEqual(slowPublic.status, 404)

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const headers = yield* auth()
    const slowAdmin = yield* origin.call(
      new Request(`https://monitor.naufaldi.com/api/admin/foto/${servedId}`, { headers }),
    )
    assert.strictEqual(slowAdmin.status, 404)

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const puts = origin.photos.puts.length
    const takedown = yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify({ id: takenDownId, action: "takedown", note: "tarik" }),
      }),
    )
    assert.strictEqual(takedown.status, 200)
    assert.strictEqual(origin.photos.puts.length, puts)
    const row = origin.cell("SELECT status, review_note, photo_key FROM laporan_warga WHERE id = ?", takenDownId)
    assert.deepStrictEqual({ ...row }, { status: "rejected", review_note: "tarik", photo_key: null })
  }),
)

const decideAs = (origin: ReturnType<typeof harness>, body: Record<string, unknown>) =>
  Effect.gen(function* () {
    return yield* origin.call(
      new Request("https://monitor.naufaldi.com/api/admin/decide", {
        method: "POST",
        headers: yield* auth(),
        body: JSON.stringify(body),
      }),
    )
  })

const adminPhotoOf = (origin: ReturnType<typeof harness>, id: string) =>
  Effect.gen(function* () {
    return yield* origin.call(
      new Request(`https://monitor.naufaldi.com/api/admin/foto/${id}`, { headers: yield* auth() }),
    )
  })

const queueItem = (origin: ReturnType<typeof harness>, id: string) =>
  Effect.gen(function* () {
    const queue = yield* bodyOf(
      yield* origin.call(new Request("https://monitor.naufaldi.com/api/admin/queue", { headers: yield* auth() })),
    )
    return (queue.items as Array<Record<string, unknown>>).find((item) => item.id === id)
  })

it.effect("a pending photo is reviewable until 30 days after submission and never after", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const id = "a5a5a5a5-a5a5-4a5a-8a5a-a5a5a5a5a5a5"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    yield* post(origin, id, { photo: true })
    origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([1, 4]))

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const lastSecond = yield* adminPhotoOf(origin, id)
    assert.strictEqual(lastSecond.status, 200)
    assert.deepStrictEqual([...(yield* Effect.promise(() => lastSecond.bytes()))], [1, 4])
    assert.strictEqual((yield* queueItem(origin, id))?.photoExpired, false)

    for (const at of ["2026-11-07T03:00:00.000Z", "2026-11-08T03:00:00.000Z"]) {
      yield* TestClock.setTime(DateTime.unsafeMake(at))
      const reads = origin.photos.gets.length
      const expired = yield* adminPhotoOf(origin, id)
      assert.strictEqual(expired.status, 404)
      assert.strictEqual(origin.photos.gets.length, reads)
      const item = yield* queueItem(origin, id)
      assert.strictEqual(item?.photoExpired, true)
      assert.strictEqual(item?.price, 16000)
    }
    assert.strictEqual((yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))).status, 404)
    assert.strictEqual(
      (yield* origin.call(new Request(`https://monitor.naufaldi.com/api/admin/foto/${id}`))).status,
      401,
    )
    const row = origin.cell("SELECT status, photo_key, submitted_at FROM laporan_warga WHERE id = ?", id)
    assert.deepStrictEqual(
      { ...row },
      { status: "pending", photo_key: `pending/${id}.jpg`, submitted_at: "2026-10-08T03:00:00.000Z" },
    )
  }),
)

it.effect("deciding an expired pending report keeps the decision but never republishes its photo", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const approvedId = "a6a6a6a6-a6a6-4a6a-8a6a-a6a6a6a6a6a6"
    const rejectedId = "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-08-01T03:00:00.000Z"))
    for (const id of [approvedId, rejectedId]) {
      yield* post(origin, id, { photo: true, placeCode: "3273" })
      origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([2]))
    }

    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    assert.strictEqual(
      (yield* decideAs(origin, { id: approvedId, action: "approve", evidence: "receipt" })).status,
      200,
    )
    assert.strictEqual((yield* decideAs(origin, { id: rejectedId, action: "reject", note: "foto lama" })).status, 200)

    assert.deepStrictEqual(
      origin.photos.puts.filter((key) => key.startsWith("decided/")),
      [],
    )
    assert.deepStrictEqual([...origin.photos.objects.keys()], [])
    assert.deepStrictEqual(
      {
        ...origin.cell(
          "SELECT status, evidence, review_note, reviewed_at, photo_key FROM laporan_warga WHERE id = ?",
          approvedId,
        ),
      },
      {
        status: "reviewed",
        evidence: "receipt",
        review_note: null,
        reviewed_at: "2026-10-08T03:00:00.000Z",
        photo_key: null,
      },
    )
    assert.deepStrictEqual(
      {
        ...origin.cell(
          "SELECT status, evidence, review_note, reviewed_at, photo_key FROM laporan_warga WHERE id = ?",
          rejectedId,
        ),
      },
      {
        status: "rejected",
        evidence: null,
        review_note: "foto lama",
        reviewed_at: "2026-10-08T03:00:00.000Z",
        photo_key: null,
      },
    )
    for (const id of [approvedId, rejectedId]) {
      assert.strictEqual((yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${id}`))).status, 404)
      assert.strictEqual((yield* adminPhotoOf(origin, id)).status, 404)
    }
    const listed = yield* bodyOf(
      yield* origin.call(new Request("https://monitor.naufaldi.com/api/laporan?outlet=pasar&window=0")),
    )
    const published = (listed.rows as Array<Record<string, unknown>>).find((row) => row.id === approvedId)
    assert.strictEqual(published?.evidence, "receipt")
    assert.strictEqual(published?.hasPhoto, false)
  }),
)

it.effect("a decision that reaches the pending cutoff during a slow read does not copy the photo", () =>
  Effect.gen(function* () {
    const runtime = yield* Effect.runtime<never>()
    let readDelayMs = 0
    const origin = harness(true, false, () =>
      readDelayMs === 0
        ? Promise.resolve()
        : Runtime.runPromise(runtime)(TestClock.adjust(Duration.millis(readDelayMs))),
    )
    const freshId = "a8a8a8a8-a8a8-4a8a-8a8a-a8a8a8a8a8a8"
    const slowId = "a9a9a9a9-a9a9-4a9a-8a9a-a9a9a9a9a9a9"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    for (const id of [freshId, slowId]) {
      yield* post(origin, id, { photo: true })
      origin.photos.objects.set(`pending/${id}.jpg`, Uint8Array.from([6]))
    }

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:58.000Z"))
    assert.strictEqual((yield* decideAs(origin, { id: freshId, action: "approve", evidence: "board" })).status, 200)
    assert.strictEqual(
      origin.cell("SELECT photo_key FROM laporan_warga WHERE id = ?", freshId).photo_key,
      `decided/${freshId}.jpg`,
    )
    const shown = yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${freshId}`))
    assert.strictEqual(shown.status, 200)
    assert.deepStrictEqual([...(yield* Effect.promise(() => shown.bytes()))], [6])

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const puts = origin.photos.puts.length
    readDelayMs = 1200
    assert.strictEqual((yield* decideAs(origin, { id: slowId, action: "approve", evidence: "board" })).status, 200)
    readDelayMs = 0
    assert.strictEqual(origin.photos.puts.length, puts)
    assert.deepStrictEqual(
      { ...origin.cell("SELECT status, evidence, photo_key FROM laporan_warga WHERE id = ?", slowId) },
      {
        status: "reviewed",
        evidence: "board",
        photo_key: null,
      },
    )
    assert.strictEqual((yield* origin.call(new Request(`https://monitor.naufaldi.com/foto/${slowId}`))).status, 404)
  }),
)

it.effect("replaying a report after its pending cutoff mints no new upload", () =>
  Effect.gen(function* () {
    const origin = harness(true)
    const id = "b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5"
    yield* TestClock.setTime(DateTime.unsafeMake("2026-10-08T03:00:00.000Z"))
    const first = yield* bodyOf(yield* post(origin, id, { photo: true }))
    assert.match(String(first.uploadUrl), /pending\/b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5\.jpg\?X-Amz-Expires=600&/)

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:55:00.000Z"))
    const closing = yield* bodyOf(yield* post(origin, id, { photo: true }))
    assert.match(String(closing.uploadUrl), /pending\/b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5\.jpg\?X-Amz-Expires=300&/)

    yield* TestClock.setTime(DateTime.unsafeMake("2026-11-07T02:59:59.000Z"))
    const lastSecond = yield* bodyOf(yield* post(origin, id, { photo: true }))
    assert.match(String(lastSecond.uploadUrl), /pending\/b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5\.jpg\?X-Amz-Expires=1&/)

    for (const at of ["2026-11-07T03:00:00.000Z", "2026-12-01T03:00:00.000Z"]) {
      yield* TestClock.setTime(DateTime.unsafeMake(at))
      const late = yield* post(origin, id, { photo: true })
      assert.strictEqual(late.status, 200)
      assert.deepStrictEqual(yield* bodyOf(late), { id, status: "pending", uploadUrl: null, receiptToken: null })
    }
    assert.strictEqual(origin.count("laporan_warga"), 1)
    assert.deepStrictEqual(
      { ...origin.cell("SELECT status, photo_key, submitted_at FROM laporan_warga WHERE id = ?", id) },
      {
        status: "pending",
        photo_key: `pending/${id}.jpg`,
        submitted_at: "2026-10-08T03:00:00.000Z",
      },
    )
  }),
)

it.effect("the real signer never grants more than the time it is given, capped at 600 seconds", () =>
  Effect.gen(function* () {
    const config = {
      accountId: "acct",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "synthetic-secret",
      bucket: "monitor-pangan-laporan",
    }
    const nowMs = DateTime.unsafeMake("2026-11-07T02:59:59.000Z").epochMillis
    const short = new URL(yield* presignPendingPut(config, "b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5", nowMs, 1))
    assert.strictEqual(short.searchParams.get("X-Amz-Expires"), "1")
    const long = new URL(yield* presignPendingPut(config, "b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5", nowMs, 86400))
    assert.strictEqual(long.searchParams.get("X-Amz-Expires"), "600")
  }),
)
