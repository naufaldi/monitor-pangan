import { assert, it } from "@effect/vitest"
import { Effect, Either } from "effect"
import { readFile } from "node:fs/promises"
import { vi } from "vitest"
import worker from "./index.ts"
import { sqliteFixture } from "./sqlite-test.ts"

const COMBINED_CRON = "0 12 * * MON-FRI"
const AT_12 = 1797336000000

const SAVED: Record<number, readonly (readonly [string, number])[]> = {
  26: [["2026-12-15", 12727]],
  48: [["2026-12-15", 14100]],
  30: [["2026-12-15", 44973]],
  35: [["2026-12-15", 12123]],
  36: [["2026-12-15", 14809]],
}

type FetchMode = {
  readonly pihps?: "ok" | "fail" | "stall"
  readonly sp2kp?: "ok" | "fail" | "stall"
}

const abortError = (signal: AbortSignal | undefined) =>
  signal?.reason ?? new DOMException("The operation was aborted.", "AbortError")

const stallUntilAbort = (signal: AbortSignal | undefined) =>
  new Promise<Response>((_, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    if (signal == null) {
      reject(new Error("stalled fetch received no abort signal"))
      return
    }
    signal.addEventListener("abort", () => reject(abortError(signal)), { once: true })
  })

const fetchFixture = (mode: FetchMode = {}) => {
  const pihps: string[] = []
  const sp2kp: string[] = []
  const fetcher = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.origin === "https://www.bi.go.id" && url.pathname === "/hargapangan/WebSite/TabelHarga/GetGridDataDaerah") {
      pihps.push(url.searchParams.get("province_id") ?? "")
      if (mode.pihps === "fail") return Promise.resolve(new Response("upstream", { status: 500 }))
      if (mode.pihps === "stall") return stallUntilAbort(init?.signal ?? undefined)
      return Promise.resolve(Response.json({ data: [] }))
    }
    if (url.origin === "https://api-sp2kp.kemendag.go.id" && url.pathname === "/report/api/hnt/history-series") {
      const variant = url.searchParams.get("variant_id") ?? ""
      sp2kp.push(variant)
      if (mode.sp2kp === "fail") return Promise.resolve(new Response("{}", { status: 500 }))
      if (mode.sp2kp === "stall") return stallUntilAbort(init?.signal ?? undefined)
      const saved = SAVED[Number(variant)] ?? []
      return Promise.resolve(
        Response.json({
          status: "success",
          message: "Success retrieving HNT history",
          data: saved.map(([tanggal_data, harga]) => ({ tanggal_data, harga })),
        }),
      )
    }
    return Promise.reject(new Error(`unexpected fetch ${url}`))
  }
  return { pihps, sp2kp, fetcher }
}

const withFetch = <A, E, R>(fetcher: typeof fetch, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const original = globalThis.fetch
    globalThis.fetch = fetcher
    return effect.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          globalThis.fetch = original
        }),
      ),
    )
  })

const environment = (db: unknown, enabled?: string) => ({
  DB: db,
  ASSETS: {
    fetch: () =>
      Promise.resolve(new Response("<head></head><body>app</body>", { headers: { "content-type": "text/html" } })),
  },
  PHOTOS: {
    get: () => Promise.resolve(null),
    put: () => Promise.resolve(undefined),
    delete: () => Promise.resolve(undefined),
  },
  ...(enabled === undefined ? {} : { SP2KP_REFRESH_ENABLED: enabled }),
})

const runScheduled = (env: ReturnType<typeof environment>, scheduledTime = AT_12, fakeTimers = true) =>
  Effect.tryPromise({
    try: () => {
      if (fakeTimers) vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      let pending: Promise<unknown> | undefined
      worker.scheduled({ cron: COMBINED_CRON, scheduledTime }, env as never, {
        waitUntil: (promise) => {
          pending = promise
        },
      })
      if (pending == null) {
        if (fakeTimers) vi.useRealTimers()
        return Promise.reject(new Error("scheduled did not attach waitUntil work"))
      }
      const work = pending
      if (!fakeTimers) return work
      let settled = false
      const settle = () => {
        settled = true
      }
      work.then(settle, settle)
      const drive = (): Promise<unknown> => (settled ? work : vi.advanceTimersToNextTimerAsync().then(drive))
      return drive().finally(() => vi.useRealTimers())
    },
    catch: (cause) => cause,
  })

const jobCount = (fixture: { sqlite: { prepare: (sql: string) => { get: () => unknown } } }, source: string) =>
  (
    fixture.sqlite.prepare(`SELECT COUNT(*) AS count FROM job_runs WHERE source_id = '${source}'`).get() as {
      count: number
    }
  ).count

it.effect("wrangler declares only the combined weekday cron", () =>
  Effect.gen(function* () {
    const toml = yield* Effect.promise(() => readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"))
    assert.ok(toml.includes('crons = ["0 12 * * MON-FRI"]'))
    assert.ok(!toml.includes("15 7 * * MON-FRI"))
    assert.ok(!toml.includes("15 10 * * MON-FRI"))
  }),
)

it.effect("the weekday trigger runs PIHPS ingest and the SP2KP refresh together", () =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    const { pihps, sp2kp, fetcher } = fetchFixture()
    const env = environment(fixture.db, "true")
    yield* withFetch(fetcher as typeof fetch, runScheduled(env))
    assert.strictEqual(pihps.length, 34)
    assert.strictEqual(sp2kp.length, 5)
    assert.strictEqual(jobCount(fixture, "pihps"), 1)
    assert.strictEqual(jobCount(fixture, "sp2kp-hnt"), 1)
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'pihps'").get() as { status: string })
        .status,
      "complete",
    )
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'sp2kp-hnt'").get() as { status: string })
        .status,
      "complete",
    )
  }),
)

it.effect("a PIHPS failure still lets SP2KP finish, and the invocation stays failed", () =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    const { pihps, sp2kp, fetcher } = fetchFixture({ pihps: "fail" })
    const env = environment(fixture.db, "true")
    const outcome = yield* Effect.either(withFetch(fetcher as typeof fetch, runScheduled(env)))
    assert.isTrue(Either.isLeft(outcome))
    assert.ok(pihps.length > 0)
    assert.strictEqual(sp2kp.length, 5)
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'pihps'").get() as { status: string })
        .status,
      "error",
    )
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'sp2kp-hnt'").get() as { status: string })
        .status,
      "complete",
    )
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_prices").get() as { count: number }).count,
      5,
    )
  }),
)

it.effect("an SP2KP failure still lets PIHPS finish, and the invocation stays failed", () =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    const { pihps, sp2kp, fetcher } = fetchFixture({ sp2kp: "fail" })
    const env = environment(fixture.db, "true")
    const outcome = yield* Effect.either(withFetch(fetcher as typeof fetch, runScheduled(env)))
    assert.isTrue(Either.isLeft(outcome))
    assert.strictEqual(pihps.length, 34)
    assert.ok(sp2kp.length > 0)
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'pihps'").get() as { status: string })
        .status,
      "complete",
    )
    assert.strictEqual(
      (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'sp2kp-hnt'").get() as { status: string })
        .status,
      "error",
    )
  }),
)

it.effect("SP2KP stays gated off while PIHPS still runs on the combined trigger", () =>
  Effect.gen(function* () {
    for (const flag of [undefined, "false", "TRUE"] as const) {
      const fixture = yield* sqliteFixture
      const { pihps, sp2kp, fetcher } = fetchFixture()
      const env = environment(fixture.db, flag)
      yield* withFetch(fetcher as typeof fetch, runScheduled(env))
      assert.strictEqual(pihps.length, 34, `PIHPS ran with flag ${String(flag)}`)
      assert.strictEqual(sp2kp.length, 0, `SP2KP fetched with flag ${String(flag)}`)
      assert.strictEqual(jobCount(fixture, "pihps"), 1)
      assert.strictEqual(jobCount(fixture, "sp2kp-hnt"), 0)
      assert.strictEqual(
        (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_prices").get() as { count: number })
          .count,
        0,
      )
    }
  }),
)

it.effect(
  "a stalled PIHPS request times out, SP2KP still finishes, and the invocation fails",
  () =>
    Effect.gen(function* () {
      const fixture = yield* sqliteFixture
      const { pihps, sp2kp, fetcher } = fetchFixture({ pihps: "stall" })
      const env = environment(fixture.db, "true")
      const outcome = yield* Effect.either(withFetch(fetcher as typeof fetch, runScheduled(env, AT_12, false)))
      assert.isTrue(Either.isLeft(outcome))
      assert.ok(pihps.length > 0)
      assert.strictEqual(sp2kp.length, 5)
      assert.strictEqual(
        (
          fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'sp2kp-hnt'").get() as {
            status: string
          }
        ).status,
        "complete",
      )
      assert.strictEqual(
        (fixture.sqlite.prepare("SELECT status FROM job_runs WHERE source_id = 'pihps'").get() as { status: string })
          .status,
        "error",
      )
      assert.strictEqual(
        (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_prices").get() as { count: number })
          .count,
        5,
      )
    }),
  75_000,
)
