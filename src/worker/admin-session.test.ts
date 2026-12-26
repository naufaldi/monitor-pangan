import { assert, it } from "@effect/vitest"
import { Effect, TestClock } from "effect"
import { handleRequest, workerLayer, type WorkerEnv } from "./index.ts"
import { sqliteFixture } from "./sqlite-test.ts"

const ORIGIN = "https://monitor.example"
const EMAIL = "pemilik@example.test"
const PASSWORD = "synthetic-password-for-tests"
const SESSION_SECRET = "synthetic-session-secret-0123456789abcdef"
const LEGACY = "legacy-bearer-secret-with-32-characters!"
const REPORT = "77777777-7777-4777-8777-777777777777"

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))

/** Same format the provisioning script writes; derived here so the contract is independent of the implementation. */
const passwordHash = (password: string) =>
  Effect.promise(() => {
    const salt = new Uint8Array(16).fill(7)
    return crypto.subtle
      .importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"])
      .then((key) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256))
      .then((bits) => `pbkdf2-sha256$100000$${b64(salt)}$${b64(new Uint8Array(bits))}`)
  })

type Limiter = NonNullable<WorkerEnv["ADMIN_LOGIN_LIMITER"]>
const allowAll: Limiter = { limit: () => Promise.resolve({ success: true }) }

const setup = (patch: (env: WorkerEnv) => WorkerEnv = (env) => env) =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    yield* Effect.sync(() =>
      fixture.sqlite
        .prepare(
          "INSERT INTO laporan_warga (id, commodity_id, outlet, price, place_code, seen_on, status, submitted_at) VALUES (?, 'beras', 'pasar', 15000, '3171', '2026-12-12', 'pending', '2026-12-12T02:00:00.000Z')",
        )
        .run(REPORT),
    )
    const hash = yield* passwordHash(PASSWORD)
    const env = patch({
      DB: fixture.db,
      ASSETS: { fetch: () => Promise.resolve(new Response("shell", { headers: { "content-type": "text/plain" } })) },
      PHOTOS: {
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(undefined),
        delete: () => Promise.resolve(undefined),
      },
      ADMIN_SECRET: LEGACY,
      ADMIN_EMAIL: EMAIL,
      ADMIN_PASSWORD_HASH: hash,
      ADMIN_SESSION_SECRET: SESSION_SECRET,
      ADMIN_LOGIN_LIMITER: allowAll,
    } as WorkerEnv)
    const call = (path: string, init: RequestInit = {}) =>
      handleRequest(new Request(`${ORIGIN}${path}`, init)).pipe(Effect.provide(workerLayer(env)))
    const login = (email = EMAIL, password = PASSWORD, origin = ORIGIN) =>
      call("/api/admin/session", {
        method: "POST",
        headers: { origin, "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
        body: JSON.stringify({ email, password }),
      })
    const status = () =>
      fixture.sqlite.prepare("SELECT status FROM laporan_warga WHERE id = ?").get(REPORT) as { status: string }
    return { call, login, status, env, fixture }
  })

const cookieOf = (response: Response) => (response.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
const json = (response: Response) => Effect.promise(() => response.json() as Promise<Record<string, unknown>>)

const protectedRoutes = [
  ["/api/admin/queue", "GET"],
  ["/api/admin/reviewed", "GET"],
  [`/api/admin/foto/${REPORT}`, "GET"],
  ["/api/admin/pihps-status", "GET"],
  ["/api/admin/decide", "POST"],
] as const

it.effect("every admin route refuses requests without a session, including the retired bearer secret", () =>
  Effect.gen(function* () {
    const admin = yield* setup()
    for (const [path, method] of protectedRoutes) {
      const init =
        method === "POST"
          ? {
              method,
              headers: { origin: ORIGIN, "content-type": "application/json" },
              body: JSON.stringify({ id: REPORT, action: "approve", evidence: "none" }),
            }
          : { method }
      assert.strictEqual((yield* admin.call(path, init)).status, 401, `${method} ${path} without session`)
      const bearer = { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${LEGACY}` } }
      assert.strictEqual((yield* admin.call(path, bearer)).status, 401, `${method} ${path} with legacy bearer`)
    }
    assert.strictEqual(admin.status().status, "pending")
    assert.strictEqual((yield* admin.call("/api/admin/session")).status, 401)
  }),
)

it.effect("the owner signs in with email and password and gets a secure expiring cookie", () =>
  Effect.gen(function* () {
    const admin = yield* setup()
    yield* TestClock.setTime("2026-12-14T03:00:00Z")
    const response = yield* admin.login("  Pemilik@Example.test ")
    assert.strictEqual(response.status, 204)
    const header = response.headers.get("set-cookie") ?? ""
    for (const part of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/api/admin", "Max-Age=43200"])
      assert.include(header, part)
    assert.notInclude(header, PASSWORD)
    assert.notInclude(header, SESSION_SECRET)
    const cookie = cookieOf(response)
    assert.strictEqual((yield* admin.call("/api/admin/session", { headers: { cookie } })).status, 204)
    const queue = yield* admin.call("/api/admin/queue", { headers: { cookie } })
    assert.strictEqual(queue.status, 200)
    assert.strictEqual(((yield* json(queue)).items as unknown[]).length, 1)
    yield* TestClock.setTime("2026-12-14T14:59:59Z")
    assert.strictEqual((yield* admin.call("/api/admin/queue", { headers: { cookie } })).status, 200)
    yield* TestClock.setTime("2026-12-14T15:00:01Z")
    assert.strictEqual((yield* admin.call("/api/admin/queue", { headers: { cookie } })).status, 401)
  }),
)

it.effect("wrong, malformed or tampered credentials get one generic refusal and no cookie", () =>
  Effect.gen(function* () {
    const admin = yield* setup()
    for (const [email, password] of [
      [EMAIL, "wrong-password"],
      ["lain@example.test", PASSWORD],
      ["", ""],
    ] as const) {
      const response = yield* admin.login(email, password)
      assert.include([400, 401], response.status)
      assert.strictEqual(response.headers.get("set-cookie"), null)
      if (response.status === 401) assert.deepStrictEqual(yield* json(response), { error: "invalid_credentials" })
    }
    const cookie = cookieOf(yield* admin.login())
    const tampered = cookie.replace(/.$/, (last) => (last === "A" ? "B" : "A"))
    assert.strictEqual((yield* admin.call("/api/admin/queue", { headers: { cookie: tampered } })).status, 401)
    const forged = cookie.replace(/v1\.(\d+)/, (_m, exp) => `v1.${Number(exp) + 86_400_000}`)
    assert.strictEqual((yield* admin.call("/api/admin/queue", { headers: { cookie: forged } })).status, 401)
  }),
)

it.effect("protected writes need the same origin and a session; cross-site attempts change nothing", () =>
  Effect.gen(function* () {
    const admin = yield* setup()
    assert.strictEqual((yield* admin.login(EMAIL, PASSWORD, "https://evil.example")).status, 403)
    const cookie = cookieOf(yield* admin.login())
    const decide = (headers: Record<string, string>) =>
      admin.call("/api/admin/decide", {
        method: "POST",
        headers: { "content-type": "application/json", cookie, ...headers },
        body: JSON.stringify({ id: REPORT, action: "approve", evidence: "none" }),
      })
    assert.strictEqual((yield* decide({ origin: "https://evil.example" })).status, 403)
    assert.strictEqual((yield* decide({})).status, 403)
    assert.strictEqual(admin.status().status, "pending")
    assert.strictEqual((yield* decide({ origin: ORIGIN })).status, 200)
    assert.strictEqual(admin.status().status, "reviewed")
  }),
)

it.effect("sign out clears the cookie and rotating the password ends existing sessions", () =>
  Effect.gen(function* () {
    const admin = yield* setup()
    const cookie = cookieOf(yield* admin.login())
    const out = yield* admin.call("/api/admin/session", { method: "DELETE", headers: { origin: ORIGIN, cookie } })
    assert.strictEqual(out.status, 204)
    assert.include(out.headers.get("set-cookie") ?? "", "Max-Age=0")
    const rotatedHash = yield* passwordHash("another-synthetic-password")
    const rotated = yield* setup((env) => ({ ...env, ADMIN_PASSWORD_HASH: rotatedHash }))
    assert.strictEqual((yield* rotated.call("/api/admin/queue", { headers: { cookie } })).status, 401)
  }),
)

it.effect("missing or weak configuration fails closed without revealing values", () =>
  Effect.gen(function* () {
    const broken: ReadonlyArray<(env: WorkerEnv) => WorkerEnv> = [
      (env) => ({ ...env, ADMIN_EMAIL: undefined }),
      (env) => ({ ...env, ADMIN_PASSWORD_HASH: undefined }),
      (env) => ({ ...env, ADMIN_SESSION_SECRET: undefined }),
      (env) => ({ ...env, ADMIN_SESSION_SECRET: "too-short" }),
      (env) => ({ ...env, ADMIN_PASSWORD_HASH: (env.ADMIN_PASSWORD_HASH ?? "").replace("$100000$", "$200000$") }),
      (env) => ({ ...env, ADMIN_PASSWORD_HASH: "plaintext-password" }),
    ]
    for (const patch of broken) {
      const admin = yield* setup(patch)
      const response = yield* admin.login()
      assert.strictEqual(response.status, 503)
      assert.deepStrictEqual(yield* json(response), { error: "admin_unconfigured" })
      assert.strictEqual(response.headers.get("set-cookie"), null)
      assert.strictEqual((yield* admin.call("/api/admin/queue")).status, 401)
    }
  }),
)

it.effect("sign-in attempts are rate limited before credentials are checked, and a missing limiter fails closed", () =>
  Effect.gen(function* () {
    const keys: string[] = []
    const limited = yield* setup((env) => ({
      ...env,
      ADMIN_LOGIN_LIMITER: {
        limit: ({ key }) => {
          keys.push(key)
          return Promise.resolve({ success: false })
        },
      },
    }))
    const response = yield* limited.login()
    assert.strictEqual(response.status, 429)
    assert.strictEqual(response.headers.get("set-cookie"), null)
    assert.strictEqual(keys.length, 1)
    assert.include(keys[0], "203.0.113.9")
    const missing = yield* setup((env) => ({ ...env, ADMIN_LOGIN_LIMITER: undefined }))
    assert.strictEqual((yield* missing.login()).status, 503)
  }),
)
