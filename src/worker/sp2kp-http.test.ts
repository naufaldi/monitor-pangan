import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import type { DatabaseSync } from "node:sqlite"
import { handleSp2kpRequest } from "./sp2kp-http.ts"
import { Sp2kpReadError, Sp2kpReadStore, sp2kpReadStoreLayer } from "./sp2kp-store.ts"
import { sqliteFixture } from "./sqlite-test.ts"

const request = (path: string, method = "GET") =>
  handleSp2kpRequest(new Request(`https://example.test${path}`, { method }))
const body = (response: Response) => Effect.promise(() => response.json() as Promise<unknown>)
const national = (db: { sqlite: DatabaseSync }, date: string, commodity: string, price: number) =>
  Effect.sync(() =>
    db.sqlite
      .prepare(
        "INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at) VALUES (?, ?, 'sp2kp-hnt', ?, '2026-12-15T10:00:00.000Z')",
      )
      .run(date, commodity, price),
  )

it.effect("serves every national variant from its own store and passes unrelated paths through", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    yield* national(db, "2026-12-11", "tepung-terigu", 12707)
    yield* national(db, "2026-12-15", "tepung-terigu", 12727)
    yield* national(db, "2026-12-14", "tepung-terigu", 12724)
    yield* national(db, "2026-12-15", "ikan-kembung", 44973)
    const layer = sp2kpReadStoreLayer(db.db)
    const response = yield* request("/api/sp2kp/national").pipe(Effect.provide(layer))
    assert.strictEqual(response?.status, 200)
    assert.strictEqual(response?.headers.get("cache-control"), "no-store")
    assert.deepStrictEqual(yield* body(response!), {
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
          previous: null,
        },
        { commodityId: "tahu-putih", name: "Tahu Putih", unit: "kg", latest: null, previous: null },
        { commodityId: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", latest: null, previous: null },
      ],
    })
    assert.strictEqual(yield* request("/api/sp2kp").pipe(Effect.provide(layer)), null)
    assert.strictEqual(
      yield* request("/api/snapshot?date=2026-12-15&commodity=beras").pipe(Effect.provide(layer)),
      null,
    )
  }),
)

it.effect("answers 405 for other methods and 400 for any query parameter", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    const layer = sp2kpReadStoreLayer(db.db)
    const post = yield* request("/api/sp2kp/national", "POST").pipe(Effect.provide(layer))
    assert.strictEqual(post?.status, 405)
    assert.deepStrictEqual(yield* body(post!), { error: "method" })
    for (const query of ["?commodity=tepung-terigu", "?date=2026-12-15", "?commodity="]) {
      const response = yield* request(`/api/sp2kp/national${query}`).pipe(Effect.provide(layer))
      assert.strictEqual(response?.status, 400, query)
      assert.deepStrictEqual(yield* body(response!), { error: "invalid" })
    }
  }),
)

it.effect("hides store failures and malformed store output behind one 500", () =>
  Effect.gen(function* () {
    const failing = Layer.succeed(Sp2kpReadStore, {
      national: () => Effect.fail(new Sp2kpReadError({ message: "secret SQL" })),
    })
    const partial = Layer.succeed(Sp2kpReadStore, {
      national: () => Effect.succeed({ source: "sp2kp-hnt", series: [] } as never),
    })
    const reversed = Layer.succeed(Sp2kpReadStore, {
      national: () =>
        Effect.succeed({
          source: "sp2kp-hnt",
          series: [
            {
              commodityId: "tepung-terigu",
              name: "Tepung Terigu",
              unit: "kg",
              latest: { date: "2026-12-14", price: 12724 },
              previous: { date: "2026-12-15", price: 12727 },
            },
            { commodityId: "kedelai-impor", name: "Kedelai Impor", unit: "kg", latest: null, previous: null },
            { commodityId: "ikan-kembung", name: "Ikan Kembung", unit: "kg", latest: null, previous: null },
            { commodityId: "tahu-putih", name: "Tahu Putih", unit: "kg", latest: null, previous: null },
            { commodityId: "tempe-bungkus", name: "Tempe Bungkus", unit: "kg", latest: null, previous: null },
          ],
        } as never),
    })
    for (const layer of [failing, partial, reversed]) {
      const response = yield* request("/api/sp2kp/national").pipe(Effect.provide(layer))
      assert.strictEqual(response?.status, 500)
      assert.strictEqual(response?.headers.get("cache-control"), "no-store")
      assert.deepStrictEqual(yield* body(response!), { error: "sp2kp_read_failed" })
    }
  }),
)
