import { assert, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect, Either } from "effect"
import type { DatabaseSync } from "node:sqlite"
import worker from "./index.ts"
import { sqliteFixture } from "./sqlite-test.ts"

const SP2KP_CRON = "0 12 * * MON-FRI"
const AT_11 = 1797332400000
const AT_12 = 1797336000000
const AT_13 = 1797339600000

/** Saved public responses from MONI-25 (26, 48) and MONI-32 (30, 35, 36), 9–15 Dec 2026. */
const SAVED: Record<number, readonly (readonly [string, number])[]> = {
  26: [
    ["2026-12-09", 12699],
    ["2026-12-10", 12701],
    ["2026-12-11", 12707],
    ["2026-12-14", 12724],
    ["2026-12-15", 12727],
  ],
  48: [
    ["2026-12-09", 14005],
    ["2026-12-10", 14029],
    ["2026-12-11", 14054],
    ["2026-12-14", 14082],
    ["2026-12-15", 14100],
  ],
  30: [
    ["2026-12-09", 44987],
    ["2026-12-10", 44944],
    ["2026-12-11", 44986],
    ["2026-12-14", 44985],
    ["2026-12-15", 44973],
  ],
  35: [
    ["2026-12-09", 12110],
    ["2026-12-10", 12113],
    ["2026-12-11", 12106],
    ["2026-12-14", 12114],
    ["2026-12-15", 12123],
  ],
  36: [
    ["2026-12-09", 14708],
    ["2026-12-10", 14747],
    ["2026-12-11", 14768],
    ["2026-12-14", 14801],
    ["2026-12-15", 14809],
  ],
}
const COMMODITY: Record<number, string> = {
  26: "tepung-terigu",
  48: "kedelai-impor",
  30: "ikan-kembung",
  35: "tahu-putih",
  36: "tempe-bungkus",
}
const VARIANT_ORDER = [26, 48, 30, 35, 36]
const EXPECTED_DATES = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"]

type FetchOverrides = Record<number, unknown>

const fetchFixture = (overrides: FetchOverrides = {}) => {
  const requests: URL[] = []
  const requestedAt: number[] = []
  const fetcher = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    requests.push(url)
    requestedAt.push(Date.now())
    if (url.origin !== "https://api-sp2kp.kemendag.go.id" || url.pathname !== "/report/api/hnt/history-series") {
      return Promise.reject(new Error(`unexpected fetch ${url}`))
    }
    const headers = Object.entries((init?.headers ?? {}) as Record<string, string>)
    if (!headers.every(([name]) => name === "Accept" || name === "User-Agent")) {
      return Promise.reject(new Error("SP2KP request carried unexpected credentials or headers"))
    }
    const variant = Number(url.searchParams.get("variant_id"))
    const override = overrides[variant]
    if (override instanceof Response) return Promise.resolve(override)
    if (override != null) return Promise.resolve(Response.json(override))
    const from = url.searchParams.get("tanggal_start") ?? ""
    const to = url.searchParams.get("tanggal_end") ?? ""
    const saved = SAVED[variant] ?? []
    return Promise.resolve(
      Response.json({
        status: "success",
        message: "Success retrieving HNT history",
        data: saved
          .filter(([date]) => date >= from && date <= to)
          .map(([tanggal_data, harga]) => ({ tanggal_data, harga })),
      }),
    )
  }
  return { requests, requestedAt, fetcher }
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
  TURNSTILE_SITE_KEY: "public-site-key",
  ...(enabled === undefined ? {} : { SP2KP_REFRESH_ENABLED: enabled }),
})

/** The worker sleeps between upstream requests; fake timers advance that gap instead of waiting in real time. */
const runScheduled = (env: ReturnType<typeof environment>, scheduledTime: number) =>
  Effect.tryPromise({
    try: () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      let pending: Promise<unknown> | undefined
      worker.scheduled({ cron: SP2KP_CRON, scheduledTime }, env as never, {
        waitUntil: (promise) => {
          pending = promise
        },
      })
      if (pending == null) {
        vi.useRealTimers()
        return Promise.reject(new Error("scheduled did not attach waitUntil work"))
      }
      const work = pending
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

type Fixture = { readonly sqlite: DatabaseSync }
type PriceRow = {
  date: string
  commodity_id: string
  price: number
  revision: number
  fetched_at: string
  raw_ref: string
}
type RevisionRow = {
  date: string
  commodity_id: string
  revision: number
  price: number
  fetched_at: string
  raw_ref: string
}
type JobRow = { started_at: string; source_id: string; status: string; rows_upserted: number; note: string }

const rows = <T>(fixture: Fixture, sql: string): Effect.Effect<T[]> =>
  Effect.sync(() => fixture.sqlite.prepare(sql).all() as unknown as T[])
const prices = (fixture: Fixture) =>
  rows<PriceRow>(
    fixture,
    "SELECT date, commodity_id, price, revision, fetched_at, raw_ref FROM sp2kp_national_prices ORDER BY commodity_id, date",
  )
const revisions = (fixture: Fixture) =>
  rows<RevisionRow>(
    fixture,
    "SELECT date, commodity_id, revision, price, fetched_at, raw_ref FROM sp2kp_national_revisions ORDER BY commodity_id, date, revision",
  )
const sp2kpJobs = (fixture: Fixture) =>
  rows<JobRow>(
    fixture,
    "SELECT started_at, source_id, status, rows_upserted, note FROM job_runs WHERE source_id = 'sp2kp-hnt' ORDER BY id",
  )

const pihpsSnapshot = (fixture: Fixture) =>
  Effect.sync(() =>
    JSON.stringify({
      tables: [
        "commodities",
        "regions",
        "prices_daily",
        "source_days",
        "pihps_fresh_state",
        "pihps_archive_events",
      ].map((table) => fixture.sqlite.prepare(`SELECT * FROM ${table}`).all()),
      jobs: fixture.sqlite.prepare("SELECT * FROM job_runs WHERE source_id = 'pihps' ORDER BY id").all(),
    }),
  )

it.effect(
  "the scheduled SP2KP handler refreshes all five national staples with survey dates and provenance, without touching PIHPS",
  () =>
    Effect.gen(function* () {
      const fixture = yield* sqliteFixture
      yield* fixture.price("2026-12-14", "31", 16950)
      yield* fixture.coverage("2026-12-14", "live")
      yield* Effect.sync(() =>
        fixture.sqlite
          .prepare(
            "INSERT INTO job_runs (started_at, source_id, status, rows_upserted, note) VALUES (?, 'pihps', 'complete', 34, 'target=2026-12-14 category=complete')",
          )
          .run("2026-12-14T10:15:00.000Z"),
      )
      const pihpsBefore = yield* pihpsSnapshot(fixture)
      const { requests, requestedAt, fetcher } = fetchFixture()
      const env = environment(fixture.db, "true")
      yield* withFetch(fetcher as typeof fetch, runScheduled(env, AT_12))

      assert.deepStrictEqual(
        requests.map((url) => url.searchParams.get("variant_id")),
        VARIANT_ORDER.map(String),
      )
      assert.deepStrictEqual(
        requestedAt.slice(1).map((at, index) => at - requestedAt[index]! >= 500),
        [true, true, true, true],
      )
      for (const url of requests) {
        assert.strictEqual(url.searchParams.get("tanggal_start"), "2026-12-09")
        assert.strictEqual(url.searchParams.get("tanggal_end"), "2026-12-15")
      }
      const stored = yield* prices(fixture)
      assert.strictEqual(stored.length, 25)
      for (const variant of VARIANT_ORDER) {
        const commodity = COMMODITY[variant]
        const saved = SAVED[variant]
        assert.deepStrictEqual(
          stored
            .filter((row) => row.commodity_id === commodity)
            .map((row) => [row.date, row.price, row.revision, row.fetched_at, row.raw_ref]),
          saved.map(([date, price]) => [
            date,
            price,
            1,
            "2026-12-15T12:00:00.000Z",
            `sp2kp-hnt:${variant}:2026-12-09..2026-12-15:2026-12-15T12:00:00.000Z`,
          ]),
        )
      }
      assert.deepStrictEqual(
        stored.map((row) => row.date).filter((date, index, all) => all.indexOf(date) === index),
        EXPECTED_DATES,
      )
      const logged = yield* revisions(fixture)
      assert.strictEqual(logged.length, 25)
      const jobs = yield* sp2kpJobs(fixture)
      assert.strictEqual(jobs.length, 1)
      assert.strictEqual(jobs[0]?.source_id, "sp2kp-hnt")
      assert.strictEqual(jobs[0]?.status, "complete")
      assert.strictEqual(jobs[0]?.rows_upserted, 25)
      assert.strictEqual(jobs[0]?.started_at, "2026-12-15T12:00:00.000Z")
      assert.ok(jobs[0]?.note.includes("range=2026-12-09..2026-12-15"))
      assert.ok(jobs[0]?.note.includes("observations=25"))
      assert.ok(jobs[0]?.note.includes("changed=25"))
      assert.ok(jobs[0]?.note.includes("revisions=25"))
      assert.ok(jobs[0]?.note.includes("category=complete"))

      const response = yield* Effect.promise(() =>
        worker.fetch(new Request("https://example.test/api/sp2kp/national"), env as never),
      )
      const body = (yield* Effect.promise(() => response.json())) as {
        source: string
        series: Array<{
          commodityId: string
          latest: { date: string; price: number }
          previous: { date: string; price: number }
        }>
      }
      assert.strictEqual(body.source, "sp2kp-hnt")
      assert.deepStrictEqual(
        body.series.map((series) => [series.commodityId, series.latest, series.previous]),
        [
          ["tepung-terigu", { date: "2026-12-15", price: 12727 }, { date: "2026-12-14", price: 12724 }],
          ["kedelai-impor", { date: "2026-12-15", price: 14100 }, { date: "2026-12-14", price: 14082 }],
          ["ikan-kembung", { date: "2026-12-15", price: 44973 }, { date: "2026-12-14", price: 44985 }],
          ["tahu-putih", { date: "2026-12-15", price: 12123 }, { date: "2026-12-14", price: 12114 }],
          ["tempe-bungkus", { date: "2026-12-15", price: 14809 }, { date: "2026-12-14", price: 14801 }],
        ],
      )
      assert.strictEqual(yield* pihpsSnapshot(fixture), pihpsBefore)
    }),
  30000,
)

it.effect(
  "a repeated scheduled run is idempotent, a changed reading logs one revision, and older evidence cannot overwrite newer data",
  () =>
    Effect.gen(function* () {
      const fixture = yield* sqliteFixture
      const overrides: FetchOverrides = {}
      const { requests, fetcher } = fetchFixture(overrides)
      const env = environment(fixture.db, "true")
      yield* withFetch(
        fetcher as typeof fetch,
        Effect.gen(function* () {
          yield* runScheduled(env, AT_12)
          const firstPrices = yield* prices(fixture)
          const firstRevisions = yield* revisions(fixture)
          assert.strictEqual(firstPrices.length, 25)
          assert.strictEqual(firstRevisions.length, 25)

          requests.length = 0
          yield* runScheduled(env, AT_12)
          assert.deepStrictEqual(yield* prices(fixture), firstPrices)
          assert.deepStrictEqual(yield* revisions(fixture), firstRevisions)
          const afterRepeat = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterRepeat.length, 2)
          assert.strictEqual(afterRepeat[1]?.status, "complete")
          assert.strictEqual(afterRepeat[1]?.rows_upserted, 0)
          assert.ok(afterRepeat[1]?.note.includes("changed=0"))
          assert.strictEqual(requests.length, 5)

          overrides[26] = {
            status: "success",
            message: "Success retrieving HNT history",
            data: SAVED[26]!.map(([tanggal_data, harga]) => ({
              tanggal_data,
              harga: tanggal_data === "2026-12-15" ? 12730 : harga,
            })),
          }
          overrides[35] = {
            status: "success",
            message: "Success retrieving HNT history",
            data: SAVED[35]!.map(([tanggal_data, harga]) => ({
              tanggal_data,
              harga: tanggal_data === "2026-12-14" ? 12120 : harga,
            })),
          }
          requests.length = 0
          yield* runScheduled(env, AT_13)
          const revisedPrices = yield* prices(fixture)
          const revised = yield* revisions(fixture)
          assert.strictEqual(revisedPrices.length, 25)
          assert.strictEqual(revised.length, 27)
          assert.deepStrictEqual(
            revisedPrices.find((row) => row.commodity_id === "tepung-terigu" && row.date === "2026-12-15"),
            {
              date: "2026-12-15",
              commodity_id: "tepung-terigu",
              price: 12730,
              revision: 2,
              fetched_at: "2026-12-15T13:00:00.000Z",
              raw_ref: "sp2kp-hnt:26:2026-12-09..2026-12-15:2026-12-15T13:00:00.000Z",
            },
          )
          assert.deepStrictEqual(
            revised
              .filter((row) => row.commodity_id === "tepung-terigu" && row.date === "2026-12-15")
              .map((row) => [row.revision, row.price]),
            [
              [1, 12727],
              [2, 12730],
            ],
          )
          assert.deepStrictEqual(
            revisedPrices.find((row) => row.commodity_id === "tahu-putih" && row.date === "2026-12-14"),
            {
              date: "2026-12-14",
              commodity_id: "tahu-putih",
              price: 12120,
              revision: 2,
              fetched_at: "2026-12-15T13:00:00.000Z",
              raw_ref: "sp2kp-hnt:35:2026-12-09..2026-12-15:2026-12-15T13:00:00.000Z",
            },
          )
          const afterRevision = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterRevision[2]?.rows_upserted, 2)
          assert.ok(afterRevision[2]?.note.includes("changed=2"))
          assert.ok(afterRevision[2]?.note.includes("revisions=2"))

          delete overrides[26]
          delete overrides[35]
          requests.length = 0
          yield* runScheduled(env, AT_11)
          assert.strictEqual(requests.length, 5)
          assert.deepStrictEqual(yield* prices(fixture), revisedPrices)
          assert.deepStrictEqual(yield* revisions(fixture), revised)
          const afterStale = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterStale.length, 4)
          assert.strictEqual(afterStale[3]?.status, "complete")
          assert.strictEqual(afterStale[3]?.rows_upserted, 0)
          assert.ok(afterStale[3]?.note.includes("changed=0"))
        }),
      )
    }),
  30000,
)

it.effect(
  "failed, invalid or empty scheduled responses preserve prior readings and are visible in job runs",
  () =>
    Effect.gen(function* () {
      const fixture = yield* sqliteFixture
      const overrides: FetchOverrides = {}
      const { requests, fetcher } = fetchFixture(overrides)
      const env = environment(fixture.db, "true")
      yield* withFetch(
        fetcher as typeof fetch,
        Effect.gen(function* () {
          yield* runScheduled(env, AT_12)
          const baselinePrices = yield* prices(fixture)
          const baselineRevisions = yield* revisions(fixture)
          assert.strictEqual(baselinePrices.length, 25)

          overrides[48] = new Response("{}", { status: 500 })
          requests.length = 0
          const httpFailure = yield* Effect.either(runScheduled(env, AT_13))
          assert.isTrue(Either.isLeft(httpFailure))
          assert.deepStrictEqual(
            requests.map((url) => url.searchParams.get("variant_id")),
            ["26", "48"],
          )
          assert.deepStrictEqual(yield* prices(fixture), baselinePrices)
          assert.deepStrictEqual(yield* revisions(fixture), baselineRevisions)
          const afterHttp = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterHttp.length, 2)
          assert.strictEqual(afterHttp[1]?.started_at, "2026-12-15T13:00:00.000Z")
          assert.strictEqual(afterHttp[1]?.status, "error")
          assert.strictEqual(afterHttp[1]?.rows_upserted, 0)
          assert.ok(afterHttp[1]?.note.includes("range=2026-12-09..2026-12-15"))
          assert.ok(afterHttp[1]?.note.includes("category=Sp2kpError"))

          delete overrides[48]
          overrides[30] = {
            status: "success",
            message: "Success retrieving HNT history",
            data: SAVED[30]!.map(([tanggal_data, harga]) => ({
              tanggal_data,
              harga: tanggal_data === "2026-12-15" ? 0 : harga,
            })),
          }
          requests.length = 0
          const invalid = yield* Effect.either(runScheduled(env, AT_13))
          assert.isTrue(Either.isLeft(invalid))
          assert.deepStrictEqual(
            requests.map((url) => url.searchParams.get("variant_id")),
            ["26", "48", "30"],
          )
          assert.deepStrictEqual(yield* prices(fixture), baselinePrices)
          assert.deepStrictEqual(yield* revisions(fixture), baselineRevisions)
          const afterInvalid = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterInvalid.length, 3)
          assert.strictEqual(afterInvalid[2]?.status, "error")
          assert.strictEqual(afterInvalid[2]?.rows_upserted, 0)

          for (const variant of VARIANT_ORDER) {
            overrides[variant] = { status: "success", message: "Success retrieving HNT history", data: [] }
          }
          requests.length = 0
          yield* runScheduled(env, AT_13)
          assert.strictEqual(requests.length, 5)
          assert.deepStrictEqual(yield* prices(fixture), baselinePrices)
          assert.deepStrictEqual(yield* revisions(fixture), baselineRevisions)
          const afterEmpty = yield* sp2kpJobs(fixture)
          assert.strictEqual(afterEmpty.length, 4)
          assert.strictEqual(afterEmpty[3]?.status, "complete")
          assert.strictEqual(afterEmpty[3]?.rows_upserted, 0)
          assert.ok(afterEmpty[3]?.note.includes("observations=0"))
          assert.ok(afterEmpty[3]?.note.includes("changed=0"))
        }),
      )
    }),
  30000,
)

it.effect("the SP2KP scheduled job is disabled by default and makes no requests or database access", () =>
  Effect.gen(function* () {
    for (const flag of [undefined, "false", "TRUE"] as const) {
      const fixture = yield* sqliteFixture
      const state = { calls: 0 }
      const db = {
        prepare: (sql: string) => {
          state.calls++
          return fixture.db.prepare(sql)
        },
        batch: (statements: Parameters<typeof fixture.db.batch>[0]) => {
          state.calls++
          return fixture.db.batch(statements)
        },
        exec: (sql: string) => {
          state.calls++
          return fixture.db.exec(sql)
        },
      }
      const { requests, fetcher } = fetchFixture()
      const env = environment(db, flag)
      yield* withFetch(fetcher as typeof fetch, runScheduled(env, AT_12))
      assert.strictEqual(requests.length, 0, `fetch called with flag ${String(flag)}`)
      assert.strictEqual(state.calls, 0, `D1 accessed with flag ${String(flag)}`)
      assert.strictEqual(
        (yield* rows<{ count: number }>(fixture, "SELECT COUNT(*) AS count FROM sp2kp_national_prices"))[0]?.count,
        0,
      )
      assert.strictEqual(
        (yield* rows<{ count: number }>(fixture, "SELECT COUNT(*) AS count FROM sp2kp_national_revisions"))[0]?.count,
        0,
      )
      assert.strictEqual(
        (yield* rows<{ count: number }>(fixture, "SELECT COUNT(*) AS count FROM job_runs"))[0]?.count,
        0,
      )
    }
  }),
)
