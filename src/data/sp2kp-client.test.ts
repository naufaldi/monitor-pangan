import { assert, it } from "@effect/vitest"
import { Effect, Either } from "effect"
import { fetchSp2kpNational } from "./sp2kp-client.ts"
import type { Sp2kpNational } from "./sp2kp-schema.ts"
import { handleSp2kpRequest } from "../worker/sp2kp-http.ts"
import { sp2kpReadStoreLayer } from "../worker/sp2kp-store.ts"
import { sqliteFixture } from "../worker/sqlite-test.ts"

const payload: Sp2kpNational = {
  source: "sp2kp-hnt",
  series: [
    {
      commodityId: "tepung-terigu",
      name: "Tepung Terigu",
      unit: "kg",
      latest: { date: "2026-12-15", price: 12727 },
      previous: { date: "2026-12-14", price: 12724 },
    },
    { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: null, previous: null },
    {
      commodityId: "ikan-kembung",
      name: "Ikan Kembung",
      unit: "kg",
      latest: { date: "2026-12-15", price: 44973 },
      previous: { date: "2026-12-14", price: 44985 },
    },
    {
      commodityId: "tahu-putih",
      name: "Tahu Putih",
      unit: "kg",
      latest: { date: "2026-12-15", price: 12123 },
      previous: { date: "2026-12-14", price: 12114 },
    },
    {
      commodityId: "tempe-bungkus",
      name: "Tempe Bungkus",
      unit: "kg",
      latest: { date: "2026-12-15", price: 14809 },
      previous: { date: "2026-12-14", price: 14801 },
    },
  ],
}
const transport =
  (body: unknown, status = 200): typeof fetch =>
  () =>
    Promise.resolve(Response.json(body, { status }))

it.effect("requests the national HNT endpoint without a cache and decodes the answer", () =>
  Effect.gen(function* () {
    let url = ""
    let init: RequestInit | undefined
    const fetcher: typeof fetch = (input, options) => {
      url = String(input)
      init = options
      return Promise.resolve(Response.json(payload))
    }
    const national = yield* fetchSp2kpNational(fetcher)
    assert.strictEqual(url, "/api/sp2kp/national")
    assert.strictEqual(init?.cache, "no-store")
    assert.deepStrictEqual(national, payload)
  }),
)

it.effect("rejects a partial or malformed payload instead of rendering it", () =>
  Effect.gen(function* () {
    for (const body of [
      {},
      { ...payload, source: "pihps" },
      { ...payload, series: payload.series.slice(0, 1) },
      { ...payload, series: payload.series.slice(0, 4) },
      { ...payload, series: [payload.series[1], payload.series[0], ...payload.series.slice(2)] },
      { ...payload, series: [...payload.series.slice(0, 2), payload.series[3], payload.series[2], payload.series[4]] },
      {
        ...payload,
        series: [{ ...payload.series[0], latest: { date: "2026-12-15", price: 0 } }, ...payload.series.slice(1)],
      },
      {
        ...payload,
        series: [{ ...payload.series[0], latest: { date: "2026-02-30", price: 12727 } }, ...payload.series.slice(1)],
      },
      {
        ...payload,
        series: [{ ...payload.series[0], previous: { date: "2026-12-16", price: 12724 } }, ...payload.series.slice(1)],
      },
      { ...payload, series: [{ ...payload.series[0], unit: "liter" }, ...payload.series.slice(1)] },
      {
        ...payload,
        series: [
          ...payload.series.slice(0, 2),
          { ...payload.series[2], commodityId: "ikan-tongkol" },
          ...payload.series.slice(3),
        ],
      },
    ]) {
      const result = yield* Effect.either(fetchSp2kpNational(transport(body)))
      assert.ok(Either.isLeft(result), JSON.stringify(body))
    }
  }),
)

it.effect("fails on server, JSON and network errors and releases the body of a failed response", () =>
  Effect.gen(function* () {
    const failed = [Response.json({}, { status: 500 }), Response.json({}, { status: 503 })]
    for (const fetcher of [
      () => Promise.resolve(failed[0]!),
      () => Promise.resolve(failed[1]!),
      () => Promise.resolve(new Response("{not json")),
      () => Promise.reject(new Error("offline")),
    ] as const) {
      assert.ok(Either.isLeft(yield* Effect.either(fetchSp2kpNational(fetcher))))
    }
    assert.ok(
      failed.every((response) => response.bodyUsed),
      "an unread error body would hold its connection open",
    )
  }),
)

it.effect("the client speaks the actual Worker HTTP contract over the SQLite read store", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    yield* Effect.sync(() =>
      db.sqlite
        .prepare(
          "INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at) VALUES ('2026-12-15', 'kedelai-impor', 'sp2kp-hnt', 14100, '2026-12-15T10:00:00.000Z')",
        )
        .run(),
    )
    yield* Effect.sync(() =>
      db.sqlite
        .prepare(
          "INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at) VALUES ('2026-12-15', 'tahu-putih', 'sp2kp-hnt', 12123, '2026-12-15T10:00:00.000Z')",
        )
        .run(),
    )
    const fetcher: typeof fetch = (input) =>
      Effect.runPromise(
        handleSp2kpRequest(new Request(new URL(String(input), "https://test.local"))).pipe(
          Effect.provide(sp2kpReadStoreLayer(db.db)),
          Effect.map((response) => response!),
        ),
      )
    const national = yield* fetchSp2kpNational(fetcher)
    assert.deepStrictEqual(
      national.series.map((series) => series.latest),
      [null, { date: "2026-12-15", price: 14100 }, null, { date: "2026-12-15", price: 12123 }, null],
    )
  }),
)
