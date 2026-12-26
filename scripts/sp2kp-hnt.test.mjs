import { assert, it } from "@effect/vitest"
import { afterAll } from "vitest"
import { Effect, Either } from "effect"
import { DatabaseSync } from "node:sqlite"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import { migrationStatements } from "../src/worker/d1-store.ts"
import { addIsoDays } from "../src/lib/civil-date.ts"
import { SP2KP_COMMODITIES } from "../src/data/sp2kp-catalog.ts"
import {
  Sp2kpError,
  fetchRange,
  observationsFromEnvelope,
  planImport,
  requestHistory,
  validateRange,
} from "./sp2kp-hnt.mjs"

const TERIGU = SP2KP_COMMODITIES[0]
/** Every spawned CLI shares one per-run compile cache, so later spawns skip recompiling the CLI and its imports. */
const compileCache = mkdtempSync(join(tmpdir(), "sp2kp-cli-cache-"))
afterAll(() => rmSync(compileCache, { recursive: true, force: true }))
const cliEnv = { ...process.env, NODE_COMPILE_CACHE: compileCache }
const FETCHED_AT = "2026-12-15T10:00:00.000Z"
/** The trusted clock a stored envelope is replayed against: 19:00 in Jakarta on the fetch day. */
const NOW = "2026-12-15T12:00:00.000Z"
/** The clock for a file fetched the next morning. */
const LATER = "2026-12-16T12:00:00.000Z"
/** One public response as received on 15 December 2026: eleven weekdays, weekends and holidays absent. */
const PUBLIC_DATA = [
  ["2026-12-01", 12698],
  ["2026-12-02", 12697],
  ["2026-12-03", 12704],
  ["2026-12-04", 12707],
  ["2026-12-07", 12698],
  ["2026-12-08", 12695],
  ["2026-12-09", 12699],
  ["2026-12-10", 12701],
  ["2026-12-11", 12707],
  ["2026-12-14", 12724],
  ["2026-12-15", 12727],
]
const envelope = (overrides = {}) => ({
  source: "sp2kp-hnt",
  endpoint:
    "https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series?tanggal_start=2026-12-01&tanggal_end=2026-12-15&variant_id=26",
  variantId: 26,
  commodityId: "tepung-terigu",
  unit: "kg",
  fetchedAt: FETCHED_AT,
  request: { from: "2026-12-01", to: "2026-12-15" },
  rawRef: "sp2kp-hnt:26:2026-12-01..2026-12-15:2026-12-15T10:00:00.000Z",
  response: {
    status: "success",
    message: "Success retrieving HNT history",
    data: PUBLIC_DATA.map(([tanggal_data, harga]) => ({ tanggal_data, harga })),
  },
  ...overrides,
})
const data = (points) => ({ status: "success", message: "Success retrieving HNT history", data: points })

const database = Effect.sync(() => {
  const sqlite = new DatabaseSync(":memory:")
  for (const statement of migrationStatements()) sqlite.exec(statement)
  return sqlite
})
const changes = (sqlite) => Number(sqlite.prepare("SELECT total_changes() AS n").get().n)
const stored = (sqlite) =>
  sqlite.prepare("SELECT date, price, revision, fetched_at FROM sp2kp_national_prices ORDER BY date").all()
const revisions = (sqlite) =>
  sqlite.prepare("SELECT date, revision, price FROM sp2kp_national_revisions ORDER BY date, revision").all()
const plan = (observations, existing = []) => planImport({ observations, existing })

it.effect(
  "keeps a well-formed public response as dated positive Rp/kg observations and leaves missing days absent",
  () =>
    Effect.gen(function* () {
      const observations = yield* observationsFromEnvelope(envelope(), NOW)
      assert.deepStrictEqual(
        observations.map((row) => [row.date, row.price]),
        PUBLIC_DATA,
      )
      assert.ok(
        observations.every(
          (row) =>
            row.commodity_id === "tepung-terigu" && row.source_id === "sp2kp-hnt" && row.fetched_at === FETCHED_AT,
        ),
      )
      assert.ok(
        !observations.some((row) => row.date === "2026-12-12"),
        "a day the source does not publish has no observation and is never zero",
      )
    }),
)

it.effect("refuses every malformed response before an import can be planned", () =>
  Effect.gen(function* () {
    const point = (overrides) => ({ tanggal_data: "2026-12-14", harga: 12724, ...overrides })
    const malformed = [
      { status: "error", message: "failed", data: [] },
      { status: "success", message: "ok", data: { "2026-12-14": 12724 } },
      data([point({ harga: 0 })]),
      data([point({ harga: -12724 })]),
      data([point({ harga: 12724.5 })]),
      data([point({ harga: "12724" })]),
      data([point({ harga: null })]),
      data([point({ tanggal_data: "2026-02-30" })]),
      data([point({ tanggal_data: "14/12/2026" })]),
      data([point({ tanggal_data: "2026-11-30" })]),
      data([point({ tanggal_data: "2026-12-16" })]),
      data([point(), point({ harga: 12730 })]),
    ]
    for (const response of malformed) {
      const result = yield* Effect.either(observationsFromEnvelope(envelope({ response }), NOW))
      assert.ok(Either.isLeft(result), JSON.stringify(response))
      assert.ok(result.left instanceof Sp2kpError)
    }
    for (const overrides of [
      { variantId: 48 },
      { variantId: 30 },
      { variantId: 30, commodityId: "tahu-putih" },
      { variantId: 20, commodityId: "ikan-tongkol" },
      { unit: "liter" },
      { source: "pihps" },
      { fetchedAt: "2026-12-15 10:00:00" },
      { request: { from: "2026-01-05", to: "2026-12-15" } },
    ]) {
      assert.ok(
        Either.isLeft(yield* Effect.either(observationsFromEnvelope(envelope(overrides), NOW))),
        JSON.stringify(overrides),
      )
    }
  }),
)

it.effect("keeps the national ikan kembung, tahu and tempe responses as their own Rp/kg variants", () =>
  Effect.gen(function* () {
    for (const [variantId, commodityId, harga] of [
      [30, "ikan-kembung", 44973],
      [35, "tahu-putih", 12123],
      [36, "tempe-bungkus", 14809],
    ]) {
      const rows = yield* observationsFromEnvelope(
        envelope({
          variantId,
          commodityId,
          endpoint: `https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series?tanggal_start=2026-12-15&tanggal_end=2026-12-15&variant_id=${variantId}`,
          request: { from: "2026-12-15", to: "2026-12-15" },
          rawRef: `sp2kp-hnt:${variantId}:2026-12-15..2026-12-15:${FETCHED_AT}`,
          response: data([{ tanggal_data: "2026-12-15", harga }]),
        }),
        NOW,
      )
      assert.deepStrictEqual(
        rows.map((row) => [row.date, row.commodity_id, row.source_id, row.price]),
        [["2026-12-15", commodityId, "sp2kp-hnt", harga]],
      )
    }
  }),
)

it.effect("holds a stored envelope to the range rules and the clock at plan time", () =>
  Effect.gen(function* () {
    for (const [label, now, overrides, reason] of [
      [
        "a range that ends after today",
        NOW,
        { request: { from: "2026-12-01", to: "2026-12-16" } },
        "range ends after today",
      ],
      [
        "a range longer than 366 days",
        "2027-02-02T12:00:00.000Z",
        { request: { from: "2026-02-01", to: addIsoDays("2026-02-01", 366) }, response: data([]) },
        "range is longer than 366 days",
      ],
      [
        "a range that starts after it ends",
        NOW,
        { request: { from: "2026-12-15", to: "2026-12-01" }, response: data([]) },
        "range starts after it ends",
      ],
      [
        "evidence dated after the clock",
        NOW,
        {
          fetchedAt: "2030-12-15T01:00:00.000Z",
          rawRef: "sp2kp-hnt:26:2026-12-01..2026-12-15:2030-12-15T01:00:00.000Z",
        },
        "after the clock",
      ],
    ]) {
      const result = yield* Effect.either(observationsFromEnvelope(envelope(overrides), now))
      assert.ok(Either.isLeft(result) && result.left instanceof Sp2kpError, label)
      assert.ok(result.left.message.includes(reason), `${label}: ${result.left.message}`)
    }
    assert.strictEqual(
      (yield* Effect.either(observationsFromEnvelope(envelope(), LATER)))._tag,
      "Right",
      "the same file is fine against a later clock",
    )
  }),
)

it.effect("bounds the fetch to an explicit range inside the HNT method period", () =>
  Effect.gen(function* () {
    for (const [from, to] of [
      ["2026-12-01", "2026-12-15"],
      ["2026-02-01", "2026-12-15"],
      ["2026-12-15", "2026-12-15"],
    ]) {
      assert.strictEqual((yield* Effect.either(validateRange(from, to, "2026-12-15")))._tag, "Right", `${from}..${to}`)
    }
    assert.strictEqual(
      (yield* Effect.either(validateRange("2026-02-01", addIsoDays("2026-02-01", 365), "2027-12-31")))._tag,
      "Right",
      "366 days inclusive",
    )
    for (const [from, to, today] of [
      ["2026-01-31", "2026-12-15", "2026-12-15"],
      ["2026-12-01", "2026-12-16", "2026-12-15"],
      ["2026-12-15", "2026-12-01", "2026-12-15"],
      ["2026-02-01", addIsoDays("2026-02-01", 366), "2027-12-31"],
      ["2026-02-30", "2026-12-15", "2026-12-15"],
      [undefined, "2026-12-15", "2026-12-15"],
    ]) {
      assert.strictEqual((yield* Effect.either(validateRange(from, to, today)))._tag, "Left", `${from}..${to}`)
    }
  }),
)

it.effect("requests one keyless public URL per variant without credentials", () =>
  Effect.gen(function* () {
    const requests = []
    const fetcher = (url, init) => {
      requests.push({ url: String(url), init })
      return Promise.resolve(Response.json(data(PUBLIC_DATA.map(([tanggal_data, harga]) => ({ tanggal_data, harga })))))
    }
    const storedEnvelope = yield* requestHistory({
      commodity: TERIGU,
      from: "2026-12-01",
      to: "2026-12-15",
      fetchedAt: FETCHED_AT,
      fetcher,
    })
    assert.strictEqual(requests.length, 1)
    const url = new URL(requests[0].url)
    assert.strictEqual(url.origin + url.pathname, "https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series")
    assert.deepStrictEqual(
      [...url.searchParams.entries()],
      [
        ["tanggal_start", "2026-12-01"],
        ["tanggal_end", "2026-12-15"],
        ["variant_id", "26"],
      ],
    )
    assert.deepStrictEqual(Object.keys(requests[0].init.headers).sort(), ["Accept", "User-Agent"])
    assert.strictEqual(storedEnvelope.rawRef, "sp2kp-hnt:26:2026-12-01..2026-12-15:2026-12-15T10:00:00.000Z")
    for (const failure of [
      () => Promise.resolve(new Response("{}", { status: 429 })),
      () => Promise.reject(new Error("connection reset")),
      () => Promise.resolve(new Response("<html>", { status: 200 })),
    ]) {
      const result = yield* Effect.either(
        requestHistory({
          commodity: TERIGU,
          from: "2026-12-01",
          to: "2026-12-15",
          fetchedAt: FETCHED_AT,
          fetcher: failure,
        }),
      )
      assert.ok(Either.isLeft(result) && result.left instanceof Sp2kpError)
    }
  }),
)

it.effect("stores one raw file per variant, keeps a refused response as evidence and stops on a failed request", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "sp2kp-fetch-")))
    const outDir = join(directory, "raw")
    const good = data(PUBLIC_DATA.map(([tanggal_data, harga]) => ({ tanggal_data, harga })))
    const requests = []
    const fetcher = (url) => {
      requests.push(String(url))
      return Promise.resolve(
        Response.json(String(url).includes("variant_id=48") ? { status: "error", message: "failed", data: [] } : good),
      )
    }
    const refused = yield* fetchRange({
      from: "2026-12-01",
      to: "2026-12-15",
      outDir,
      fetchedAt: FETCHED_AT,
      fetcher,
      sleep: () => Effect.void,
    })
    assert.strictEqual(refused.outcome, "refused")
    assert.deepStrictEqual(
      requests.map((url) => new URL(url).searchParams.get("variant_id")),
      ["26", "48", "30", "35", "36"],
    )
    assert.deepStrictEqual(
      refused.files.map((file) => [file.commodityId, file.observations, file.refused != null]),
      [
        ["tepung-terigu", 11, false],
        ["kedelai-impor", 0, true],
        ["ikan-kembung", 11, false],
        ["tahu-putih", 11, false],
        ["tempe-bungkus", 11, false],
      ],
    )
    const stored = JSON.parse(
      yield* Effect.promise(() => readFile(join(outDir, "hnt-48-2026-12-01_2026-12-15.json"), "utf8")),
    )
    assert.strictEqual(stored.response.status, "error")
    assert.strictEqual(stored.rawRef, "sp2kp-hnt:48:2026-12-01..2026-12-15:2026-12-15T10:00:00.000Z")
    const kept = yield* observationsFromEnvelope(
      JSON.parse(yield* Effect.promise(() => readFile(join(outDir, "hnt-26-2026-12-01_2026-12-15.json"), "utf8"))),
      NOW,
    )
    assert.deepStrictEqual(
      kept.map((row) => [row.date, row.price]),
      PUBLIC_DATA,
    )
    const failing = yield* Effect.either(
      fetchRange({
        from: "2026-12-01",
        to: "2026-12-15",
        outDir,
        fetchedAt: FETCHED_AT,
        sleep: () => Effect.void,
        fetcher: (url) =>
          String(url).includes("variant_id=26")
            ? Promise.resolve(Response.json(good))
            : Promise.resolve(new Response("{}", { status: 503 })),
      }),
    )
    assert.ok(Either.isLeft(failing) && failing.left instanceof Sp2kpError)
    const keptRefused = JSON.parse(
      yield* Effect.promise(() => readFile(join(outDir, "hnt-48-2026-12-01_2026-12-15.json"), "utf8")),
    )
    assert.strictEqual(
      keptRefused.response.status,
      "error",
      "a failed request leaves the earlier stored file untouched",
    )
    const before = requests.length
    const outOfRange = yield* Effect.either(
      fetchRange({
        from: "2026-01-05",
        to: "2026-12-15",
        outDir,
        fetchedAt: FETCHED_AT,
        fetcher,
        sleep: () => Effect.void,
      }),
    )
    assert.ok(Either.isLeft(outOfRange) && outOfRange.left instanceof Sp2kpError)
    assert.strictEqual(requests.length, before, "an invalid range makes no request")
    yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
  }),
)

it.effect("a first import inserts every observation once and a repeat import changes nothing", () =>
  Effect.gen(function* () {
    const sqlite = yield* database
    const observations = yield* observationsFromEnvelope(envelope(), NOW)
    const first = yield* plan(observations)
    assert.deepStrictEqual(
      {
        inserts: first.report.inserts,
        updates: first.report.updates,
        unchanged: first.report.unchanged,
        stale: first.report.stale,
      },
      { inserts: 11, updates: 0, unchanged: 0, stale: 0 },
    )
    const before = changes(sqlite)
    sqlite.exec(first.sql)
    assert.strictEqual(changes(sqlite) - before, 22, "eleven prices and eleven first revisions")
    assert.deepStrictEqual(
      stored(sqlite).map((row) => [row.date, row.price, row.revision]),
      PUBLIC_DATA.map(([date, price]) => [date, price, 1]),
    )
    // The repeat is planned against what the database now holds, then the original SQL is applied again.
    const repeat = yield* plan(
      observations,
      sqlite
        .prepare("SELECT date, commodity_id, source_id, price, fetched_at, revision FROM sp2kp_national_prices")
        .all(),
    )
    assert.deepStrictEqual(
      {
        inserts: repeat.report.inserts,
        updates: repeat.report.updates,
        unchanged: repeat.report.unchanged,
        stale: repeat.report.stale,
      },
      { inserts: 0, updates: 0, unchanged: 11, stale: 0 },
    )
    const applied = changes(sqlite)
    sqlite.exec(first.sql)
    assert.strictEqual(changes(sqlite) - applied, 0, "the same SQL applied twice writes nothing the second time")
    assert.strictEqual(revisions(sqlite).length, 11)
  }),
)

it.effect("a correction replaces the stored value once, is logged, and older evidence cannot revert it", () =>
  Effect.gen(function* () {
    const sqlite = yield* database
    const original = yield* observationsFromEnvelope(envelope(), NOW)
    sqlite.exec((yield* plan(original)).sql)
    const corrected = yield* observationsFromEnvelope(
      envelope({
        fetchedAt: "2026-12-15T11:30:00.000Z",
        rawRef: "sp2kp-hnt:26:2026-12-01..2026-12-15:2026-12-15T11:30:00.000Z",
        response: data(
          PUBLIC_DATA.map(([tanggal_data, harga]) => ({
            tanggal_data,
            harga: tanggal_data === "2026-12-14" ? 12730 : harga,
          })),
        ),
      }),
      NOW,
    )
    const correction = yield* plan(
      corrected,
      sqlite
        .prepare("SELECT date, commodity_id, source_id, price, fetched_at, revision FROM sp2kp_national_prices")
        .all(),
    )
    assert.deepStrictEqual(
      {
        inserts: correction.report.inserts,
        updates: correction.report.updates,
        unchanged: correction.report.unchanged,
      },
      { inserts: 0, updates: 1, unchanged: 10 },
    )
    assert.deepStrictEqual(correction.report.revisions, [
      { key: "2026-12-14:tepung-terigu:sp2kp-hnt", from: 12724, to: 12730, revision: 2 },
    ])
    const before = changes(sqlite)
    sqlite.exec(correction.sql)
    assert.strictEqual(changes(sqlite) - before, 2, "one revision row and one updated price")
    assert.deepStrictEqual(
      stored(sqlite).filter((row) => row.date === "2026-12-14"),
      [{ date: "2026-12-14", price: 12730, revision: 2, fetched_at: "2026-12-15T11:30:00.000Z" }],
    )
    assert.deepStrictEqual(
      revisions(sqlite).filter((row) => row.date === "2026-12-14"),
      [
        { date: "2026-12-14", revision: 1, price: 12724 },
        { date: "2026-12-14", revision: 2, price: 12730 },
      ],
    )
    // Replaying the older file must not restore the superseded value.
    const stale = yield* plan(
      original,
      sqlite
        .prepare("SELECT date, commodity_id, source_id, price, fetched_at, revision FROM sp2kp_national_prices")
        .all(),
    )
    assert.deepStrictEqual(
      {
        inserts: stale.report.inserts,
        updates: stale.report.updates,
        unchanged: stale.report.unchanged,
        stale: stale.report.stale,
      },
      { inserts: 0, updates: 0, unchanged: 10, stale: 1 },
    )
    const applied = changes(sqlite)
    sqlite.exec(stale.sql)
    assert.strictEqual(changes(sqlite) - applied, 0)
    assert.strictEqual(stored(sqlite).find((row) => row.date === "2026-12-14").price, 12730)
  }),
)

it.effect("an import never writes PIHPS tables, coverage, jobs or the freshness revision", () =>
  Effect.gen(function* () {
    const sqlite = yield* database
    sqlite.exec(`INSERT INTO prices_daily (date, commodity_id, region_code, level, price, source_id) VALUES ('2026-09-16', 'beras', '31', 'eceran', 16950, 'pihps');
    INSERT INTO source_days (date, source_id, status, checked_at) VALUES ('2026-09-16', 'pihps', 'live', '2026-09-16T07:15:00.000Z');
    INSERT INTO job_runs (started_at, source_id, status, rows_upserted, note) VALUES ('2026-09-16T07:15:00.000Z', 'pihps', 'complete', 340, 'target=2026-09-16');`)
    const pihps = () =>
      JSON.stringify(
        ["commodities", "regions", "prices_daily", "source_days", "job_runs", "pihps_fresh_state"].map((table) =>
          sqlite.prepare(`SELECT * FROM ${table}`).all(),
        ),
      )
    const revision = () => sqlite.prepare("SELECT revision FROM pihps_fresh_state WHERE id = 1").get().revision
    const before = pihps()
    const beforeRevision = revision()
    const { sql } = yield* plan(yield* observationsFromEnvelope(envelope(), NOW))
    for (const table of [
      "commodities",
      "regions",
      "prices_daily",
      "source_days",
      "job_runs",
      "pihps_fresh_state",
      "pihps_archive_events",
    ])
      assert.ok(!sql.includes(table), table)
    sqlite.exec(sql)
    assert.strictEqual(pihps(), before)
    assert.strictEqual(sqlite.prepare("SELECT COUNT(*) AS n FROM commodities").get().n, 10)
    assert.strictEqual(revision(), beforeRevision)
    assert.strictEqual(sqlite.prepare("SELECT COUNT(*) AS n FROM sp2kp_national_prices").get().n, 11)
  }),
)

it.effect("rejects an input that states two prices for one day and keeps overlapping files deterministic", () =>
  Effect.gen(function* () {
    const first = yield* observationsFromEnvelope(envelope(), NOW)
    const second = yield* observationsFromEnvelope(
      envelope({
        fetchedAt: "2026-12-16T02:00:00.000Z",
        request: { from: "2026-12-14", to: "2026-12-16" },
        response: data([
          { tanggal_data: "2026-12-14", harga: 12724 },
          { tanggal_data: "2026-12-15", harga: 12799 },
          { tanggal_data: "2026-12-16", harga: 12801 },
        ]),
      }),
      LATER,
    )
    const conflict = yield* Effect.either(plan([...first, ...second]))
    assert.ok(Either.isLeft(conflict) && conflict.left instanceof Sp2kpError)
    assert.ok(conflict.left.message.includes("2026-12-15:tepung-terigu:sp2kp-hnt"))
    const agreed = yield* plan([
      ...first,
      ...second.map((row) => (row.date === "2026-12-15" ? { ...row, price: 12727 } : row)),
    ])
    assert.deepStrictEqual(
      { inserts: agreed.report.inserts, updates: agreed.report.updates, unchanged: agreed.report.unchanged },
      { inserts: 12, updates: 0, unchanged: 0 },
    )
    const newest = yield* plan([
      ...second.map((row) => (row.date === "2026-12-15" ? { ...row, price: 12727 } : row)),
      ...first,
    ])
    assert.deepStrictEqual(newest.report.inserts, 12)
    const emitted = new Map(
      [...newest.sql.matchAll(/json_each\('(.*?)'\)/g)]
        .flatMap((match) => JSON.parse(match[1]))
        .map((row) => [row.date, row]),
    )
    assert.strictEqual(emitted.size, 12)
    assert.strictEqual(
      emitted.get("2026-12-15").fetchedAt,
      "2026-12-16T02:00:00.000Z",
      "the newer file supplies the evidence for the overlapping day",
    )
    assert.strictEqual(emitted.get("2026-12-14").fetchedAt, "2026-12-16T02:00:00.000Z")
    assert.strictEqual(emitted.get("2026-12-11").fetchedAt, FETCHED_AT)
  }),
)

it.effect("splits a long import into bounded statements and applies every row", () =>
  Effect.gen(function* () {
    const sqlite = yield* database
    // Built directly: one envelope may not span more than 366 days, and chunking is the planner's job.
    const observations = Array.from({ length: 400 }, (_, index) => ({
      date: addIsoDays("2026-02-02", index),
      commodity_id: "tepung-terigu",
      source_id: "sp2kp-hnt",
      price: 12000 + index,
      fetched_at: "2027-03-08T10:00:00.000Z",
      raw_ref: "sp2kp-hnt:26:2026-02-02..2027-03-08:2027-03-08T10:00:00.000Z",
    }))
    const { report, sql } = yield* plan(observations)
    assert.strictEqual(report.inserts, 400)
    assert.ok(report.statements > 3, "more than one chunk of guarded statements")
    assert.ok(sql.split("\n").every((line) => Buffer.byteLength(line) < 100000))
    sqlite.exec(sql)
    assert.strictEqual(sqlite.prepare("SELECT COUNT(*) AS n FROM sp2kp_national_prices").get().n, 400)
    assert.strictEqual(sqlite.prepare("SELECT COUNT(*) AS n FROM sp2kp_national_revisions").get().n, 400)
  }),
)

it.effect(
  "the CLI refuses a malformed raw file without writing SQL, and plans against a read-only local baseline",
  () =>
    Effect.gen(function* () {
      const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "sp2kp-cli-")))
      const baseline = join(directory, "local-d1.sqlite")
      yield* Effect.sync(() => {
        const sqlite = new DatabaseSync(baseline)
        for (const statement of migrationStatements()) sqlite.exec(statement)
        sqlite.close()
      })
      const raw = join(directory, "hnt-26-2026-12-01_2026-12-15.json")
      const out = join(directory, "import.sql")
      const cli = fileURLToPath(new URL("./sp2kp-cli.mjs", import.meta.url))
      const run = (args) =>
        Effect.tryPromise({
          try: () => promisify(execFile)(process.execPath, [cli, ...args], { cwd: directory, env: cliEnv }),
          catch: (error) => error,
        }).pipe(Effect.either)
      yield* Effect.promise(() =>
        writeFile(raw, JSON.stringify(envelope({ response: data([{ tanggal_data: "2026-12-14", harga: 0 }]) }))),
      )
      const refused = yield* run(["plan", "--raw", raw, "--existing-db", baseline, "--out", out])
      assert.ok(Either.isLeft(refused) && refused.left.code === 1)
      assert.ok(refused.left.stdout.includes('"outcome":"error"'))
      assert.strictEqual(
        yield* Effect.promise(() =>
          stat(out).then(
            () => true,
            () => false,
          ),
        ),
        false,
        "no SQL file is written for a refused import",
      )
      const missingBaseline = yield* run(["plan", "--raw", raw, "--out", out])
      assert.ok(Either.isLeft(missingBaseline) && missingBaseline.left.code === 1, "a baseline is mandatory")
      yield* Effect.promise(() => writeFile(raw, JSON.stringify(envelope())))
      const planned = yield* run(["plan", "--raw", raw, "--existing-db", baseline, "--out", out])
      assert.ok(Either.isRight(planned), planned._tag === "Left" ? planned.left.stdout : "")
      const receipt = JSON.parse(planned.right.stdout)
      assert.deepStrictEqual(
        [receipt.outcome, receipt.inserts, receipt.updates, receipt.unchanged, receipt.stale],
        ["ok", 11, 0, 0, 0],
      )
      const report = JSON.parse(yield* Effect.promise(() => readFile(`${out}.report.json`, "utf8")))
      assert.strictEqual(report.baseline, baseline)
      assert.strictEqual((yield* Effect.promise(() => readFile(out, "utf8"))).includes("sp2kp_national_prices"), true)
      yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
    }),
)

/**
 * A disposable tree with a baseline, a raw input, an earlier plan and four aliases. Every command
 * runs with `directory` as its working directory, so relative paths are relative to it.
 */
const pathFixture = Effect.gen(function* () {
  const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "sp2kp-cli-paths-")))
  const target = join(directory, "target")
  yield* Effect.promise(() => mkdir(join(target, "sub"), { recursive: true }))
  const baseline = join(target, "db")
  yield* Effect.sync(() => {
    const sqlite = new DatabaseSync(baseline)
    for (const statement of migrationStatements()) sqlite.exec(statement)
    sqlite.close()
  })
  const raw = join(target, "raw")
  yield* Effect.promise(() => writeFile(raw, JSON.stringify(envelope())))
  const previous = join(directory, "previous.sql")
  yield* Effect.promise(() => writeFile(previous, "-- an earlier plan\n"))
  yield* Effect.promise(() => symlink(baseline, join(directory, "alias.sql")))
  yield* Effect.promise(() => link(baseline, join(directory, "hard.sqlite")))
  // A link to a directory, and a link to a file that does not exist yet.
  yield* Effect.promise(() => symlink(join("target", "sub"), join(directory, "link")))
  yield* Effect.promise(() => symlink("future", join(directory, "dangling")))
  const cli = fileURLToPath(new URL("./sp2kp-cli.mjs", import.meta.url))
  const run = (args) =>
    Effect.tryPromise({
      try: () => promisify(execFile)(process.execPath, [cli, ...args], { cwd: directory, env: cliEnv }),
      catch: (error) => error,
    }).pipe(Effect.either)
  const digest = (path) => Effect.sync(() => createHash("sha256").update(readFileSync(path)).digest("hex"))
  const files = { baseline, raw, hard: join(directory, "hard.sqlite"), previous }
  const before = {}
  for (const [name, path] of Object.entries(files)) before[name] = yield* digest(path)
  const plan = ["plan", "--raw", raw, "--existing-db", baseline]
  /** What a refusal has to look like: exit 1 with a reason, every file byte-identical, nothing created. */
  const refusal = (label, args, absent = []) =>
    Effect.gen(function* () {
      const result = yield* run(args)
      const problems = []
      if (
        Either.isRight(result) ||
        result.left.code !== 1 ||
        !result.left.stdout.includes('"outcome":"error"') ||
        !/refusing to (write|overwrite)/.test(result.left.stdout)
      )
        problems.push(`${label}: not refused`)
      for (const [name, path] of Object.entries(files))
        if ((yield* digest(path)) !== before[name]) problems.push(`${label}: ${name} bytes changed`)
      for (const name of absent)
        if (
          yield* Effect.promise(() =>
            stat(join(directory, name)).then(
              () => true,
              () => false,
            ),
          )
        )
          problems.push(`${label}: ${name} was written`)
      return problems
    })
  return { directory, baseline, raw, previous, plan, run, digest, before, refusal }
})

it.effect("the planner refuses an output path that is its baseline or a raw input, through any alias", () =>
  Effect.gen(function* () {
    const { directory, baseline, raw, plan, refusal } = yield* pathFixture
    const problems = [
      ...(yield* refusal("output over the baseline", [...plan, "--out", baseline])),
      ...(yield* refusal("output through a symlink", [...plan, "--out", join(directory, "alias.sql")])),
      ...(yield* refusal("output through a hard link", [...plan, "--out", join(directory, "hard.sqlite")])),
      ...(yield* refusal("output through a directory link and ..", [...plan, "--out", "link/../db"])),
      ...(yield* refusal("output over a raw input", [...plan, "--out", raw])),
    ]
    assert.deepStrictEqual(problems, [])
    yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
  }),
)

it.effect(
  "the planner refuses a report path that is its baseline, a raw input, the output, or a link to a file that does not exist yet",
  () =>
    Effect.gen(function* () {
      const { directory, baseline, raw, plan, refusal } = yield* pathFixture
      const problems = [
        ...(yield* refusal(
          "report over the baseline",
          [...plan, "--out", "plan.sql", "--report", baseline],
          ["plan.sql"],
        )),
        ...(yield* refusal("report over a raw input", [...plan, "--out", "plan.sql", "--report", raw], ["plan.sql"])),
        ...(yield* refusal(
          "report through a directory link and ..",
          [...plan, "--out", "plan.sql", "--report", "link/../raw"],
          ["plan.sql"],
        )),
        ...(yield* refusal("output equal to the report", [...plan, "--out", "same", "--report", "same"], ["same"])),
        ...(yield* refusal(
          "report through a dangling link to the output",
          [...plan, "--out", "future", "--report", "dangling"],
          ["future"],
        )),
      ]
      assert.deepStrictEqual(problems, [])
      yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
    }),
)

it.effect("the planner refuses a baseline named as a SQLite URI, which the file system check cannot compare", () =>
  Effect.gen(function* () {
    const { directory, baseline, raw, plan, refusal } = yield* pathFixture
    const problems = [
      ...(yield* refusal("output over the baseline named as an absolute URI", [
        "plan",
        "--raw",
        raw,
        "--existing-db",
        `file:${baseline}?mode=ro`,
        "--out",
        baseline,
      ])),
      ...(yield* refusal(
        "report over the baseline named as a relative URI",
        ["plan", "--raw", raw, "--existing-db", "file:target/db", "--out", "plan.sql", "--report", baseline],
        ["plan.sql"],
      )),
    ]
    assert.deepStrictEqual(problems, [])
    yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
  }),
)

it.effect("the planner only creates files: it never overwrites an earlier plan", () =>
  Effect.gen(function* () {
    const { directory, baseline, previous, plan, run, digest, before, refusal } = yield* pathFixture
    const problems = [
      ...(yield* refusal("output over an earlier plan", [...plan, "--out", previous])),
      ...(yield* refusal(
        "report over an earlier plan",
        [...plan, "--out", "new.sql", "--report", previous],
        ["new.sql"],
      )),
    ]
    assert.deepStrictEqual(problems, [])
    // An ordinary plan into a directory that does not exist yet still works.
    const fresh = yield* run([...plan, "--out", join(directory, "new", "import.sql")])
    assert.ok(Either.isRight(fresh), fresh._tag === "Left" ? fresh.left.stdout : "")
    assert.strictEqual(yield* digest(baseline), before.baseline)
    yield* Effect.promise(() => rm(directory, { recursive: true, force: true }))
  }),
)
