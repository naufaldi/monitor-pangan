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
  readonly pihps?: "ok" | "fail" | ((signal: AbortSignal | undefined) => Promise<Response>)
  readonly sp2kp?: "ok" | "fail"
}

const fetchFixture = (mode: FetchMode = {}) => {
  const pihps: string[] = []
  const sp2kp: string[] = []
  const fetcher = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.origin === "https://www.bi.go.id" && url.pathname === "/hargapangan/WebSite/TabelHarga/GetGridDataDaerah") {
      pihps.push(url.searchParams.get("province_id") ?? "")
      if (mode.pihps === "fail") return Promise.resolve(new Response("upstream", { status: 500 }))
      if (typeof mode.pihps === "function") return mode.pihps(init?.signal ?? undefined)
      return Promise.resolve(Response.json({ data: [] }))
    }
    if (url.origin === "https://api-sp2kp.kemendag.go.id" && url.pathname === "/report/api/hnt/history-series") {
      const variant = url.searchParams.get("variant_id") ?? ""
      sp2kp.push(variant)
      if (mode.sp2kp === "fail") return Promise.resolve(new Response("{}", { status: 500 }))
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

const runScheduled = (env: ReturnType<typeof environment>) =>
  Effect.tryPromise({
    try: () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      let pending: Promise<unknown> | undefined
      worker.scheduled({ cron: COMBINED_CRON, scheduledTime: AT_12 }, env as never, {
        waitUntil: (promise) => {
          pending = promise
        },
      })
      if (pending == null) {
        return Promise.reject(new Error("scheduled did not attach waitUntil work"))
      }
      const work = pending
      let settled = false
      const settle = () => {
        settled = true
      }
      work.then(settle, settle)
      const drive = (): Promise<unknown> => (settled ? work : vi.advanceTimersToNextTimerAsync().then(drive))
      return drive()
    },
    catch: (cause) => cause,
  }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())))

const jobCount = (fixture: { sqlite: { prepare: (sql: string) => { get: () => unknown } } }, source: string) =>
  (
    fixture.sqlite.prepare(`SELECT COUNT(*) AS count FROM job_runs WHERE source_id = '${source}'`).get() as {
      count: number
    }
  ).count

it.effect("wrangler declares only the combined weekday cron", () =>
  Effect.gen(function* () {
    const toml = yield* Effect.promise(() => readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"))
    assert.deepStrictEqual(
      toml
        .split("\n")
        .filter((line) => /^\s*crons\s*=/.test(line))
        .map((line) => line.trim()),
      ['crons = ["0 12 * * MON-FRI"]'],
    )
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
        (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_revisions").get() as { count: number })
          .count,
        0,
      )
      assert.strictEqual(
        (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_prices").get() as { count: number })
          .count,
        0,
      )
    }
  }),
)

it.effect("a stalled PIHPS request times out, SP2KP still finishes, and the invocation fails", () =>
  Effect.gen(function* () {
    const fixture = yield* sqliteFixture
    const budgets = new Map<AbortSignal, number>()
    const abortedAfter: number[] = []
    const { pihps, sp2kp, fetcher } = fetchFixture({
      pihps: (signal) =>
        new Promise<Response>((_, reject) => {
          if (!signal || signal.aborted) {
            reject(new Error("expected a live timeout signal"))
            return
          }
          signal.addEventListener(
            "abort",
            () => {
              const budget = budgets.get(signal)
              if (budget !== undefined) abortedAfter.push(budget)
              reject(signal.reason)
            },
            { once: true },
          )
        }),
    })
    const env = environment(fixture.db, "true")
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController()
      budgets.set(controller.signal, ms)
      setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), ms)
      return controller.signal
    })
    const outcome = yield* withFetch(fetcher as typeof fetch, runScheduled(env)).pipe(
      Effect.ensuring(Effect.sync(() => timeout.mockRestore())),
      Effect.either,
    )
    assert.isTrue(Either.isLeft(outcome))
    assert.ok(pihps.length > 0)
    assert.include(abortedAfter, 60_000)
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
      (fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM sp2kp_national_prices").get() as { count: number }).count,
      5,
    )
  }),
)
