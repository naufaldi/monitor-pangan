import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import type { DatabaseSync } from "node:sqlite"
import { PriceReadStore, priceReadStoreLayer } from "./price-store.ts"
import { Sp2kpReadError, Sp2kpReadStore, sp2kpReadStoreLayer } from "./sp2kp-store.ts"
import { V2_NATIONAL_SQL, sqliteFixture } from "./sqlite-test.ts"

const FETCHED_AT = "2026-12-15T10:00:00.000Z"
const national = (
  db: { sqlite: DatabaseSync },
  date: string,
  commodity: string,
  price: number | string,
  source = "sp2kp-hnt",
) =>
  Effect.sync(() =>
    db.sqlite
      .prepare(
        "INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(date, commodity, source, price, FETCHED_AT),
  )

it.effect("returns the latest two stored observations per variant, newest survey date first", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    // Inserted out of order on purpose: the answer follows the survey date, not the insertion order.
    yield* national(db, "2026-12-11", "tepung-terigu", 12707)
    yield* national(db, "2026-12-15", "tepung-terigu", 12727)
    yield* national(db, "2026-12-14", "tepung-terigu", 12724)
    yield* national(db, "2026-12-15", "kedelai-impor", 14100)
    yield* national(db, "2026-12-14", "kedelai-impor", 14082)
    yield* national(db, "2026-12-15", "ikan-kembung", 44973)
    yield* national(db, "2026-12-14", "ikan-kembung", 44985)
    yield* national(db, "2026-12-15", "tahu-putih", 12123)
    yield* national(db, "2026-12-14", "tahu-putih", 12114)
    yield* national(db, "2026-12-15", "tempe-bungkus", 14809)
    yield* national(db, "2026-12-14", "tempe-bungkus", 14801)
    const result = yield* Effect.gen(function* () {
      return yield* (yield* Sp2kpReadStore).national()
    }).pipe(Effect.provide(sp2kpReadStoreLayer(db.db)))
    assert.deepStrictEqual(result, {
      source: "sp2kp-hnt",
      series: [
        {
          commodityId: "tepung-terigu",
          name: "Tepung Terigu",
          unit: "kg",
          latest: { date: "2026-12-15", price: 12727 },
          previous: { date: "2026-12-14", price: 12724 },
        },
        {
          commodityId: "kedelai-impor",
          name: "Kedelai Impor",
          unit: "kg",
          latest: { date: "2026-12-15", price: 14100 },
          previous: { date: "2026-12-14", price: 14082 },
        },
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
    })
  }),
)

it.effect(
  "reports a variant without an observation as null, never as zero, and a lone observation without a comparison",
  () =>
    Effect.gen(function* () {
      const db = yield* sqliteFixture
      const read = () =>
        Effect.gen(function* () {
          return yield* (yield* Sp2kpReadStore).national()
        }).pipe(Effect.provide(sp2kpReadStoreLayer(db.db)))
      const empty = yield* read()
      assert.deepStrictEqual(
        empty.series.map((series) => [series.latest, series.previous]),
        [
          [null, null],
          [null, null],
          [null, null],
          [null, null],
          [null, null],
        ],
      )
      yield* national(db, "2026-12-15", "kedelai-impor", 14100)
      yield* national(db, "2026-12-15", "tempe-bungkus", 14809)
      const one = yield* read()
      assert.deepStrictEqual(
        one.series.map((series) => [series.latest, series.previous]),
        [
          [null, null],
          [{ date: "2026-12-15", price: 14100 }, null],
          [null, null],
          [null, null],
          [{ date: "2026-12-15", price: 14809 }, null],
        ],
      )
    }),
)

it.effect("reads only the HNT source, bumps no PIHPS freshness revision and stays invisible to provincial reads", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    yield* db.price("2026-09-16", "31", 16950)
    yield* db.coverage("2026-12-15", "live")
    const revision = () => db.sqlite.prepare("SELECT revision FROM pihps_fresh_state WHERE id = 1").get()?.revision
    const before = revision()
    yield* national(db, "2026-12-15", "tepung-terigu", 12727)
    yield* national(db, "2026-12-16", "tepung-terigu", 99999, "pihps")
    assert.strictEqual(revision(), before)
    const result = yield* Effect.gen(function* () {
      return yield* (yield* Sp2kpReadStore).national()
    }).pipe(Effect.provide(sp2kpReadStoreLayer(db.db)))
    assert.deepStrictEqual(result.series[0]?.latest, { date: "2026-12-15", price: 12727 })
    const snapshot = yield* Effect.gen(function* () {
      return yield* (yield* PriceReadStore).snapshot("2026-12-15", "beras")
    }).pipe(Effect.provide(priceReadStoreLayer(db.db)))
    assert.strictEqual(snapshot.nationalAvg, null)
    assert.strictEqual(snapshot.pricedCount, 0)
    assert.strictEqual(snapshot.rows.length, 38)
  }),
)

it.effect(
  "refuses anything but a positive integer at the table and rejects any other malformed stored observation",
  () =>
    Effect.gen(function* () {
      const read = (db: { db: Parameters<typeof sp2kpReadStoreLayer>[0] }) =>
        Effect.gen(function* () {
          return yield* (yield* Sp2kpReadStore).national()
        }).pipe(Effect.provide(sp2kpReadStoreLayer(db.db)))
      for (const price of [0, -1, 1.5, "12724.5", "corrupt", null] as const) {
        const db = yield* sqliteFixture
        try {
          db.sqlite
            .prepare(
              "INSERT INTO sp2kp_national_prices (date, commodity_id, source_id, price, fetched_at) VALUES ('2026-12-15', 'tepung-terigu', 'sp2kp-hnt', ?, ?)",
            )
            .run(price, FETCHED_AT)
        } catch {
          continue
        }
        assert.fail(`price ${price} was accepted`)
      }
      // The table cannot refuse a malformed date, so the reader still has to.
      for (const date of ["2026-02-30", "2026-13-01", "15/12/2026"]) {
        const db = yield* sqliteFixture
        yield* national(db, date, "tepung-terigu", 12724)
        const error = yield* Effect.flip(read(db))
        assert.ok(error instanceof Sp2kpReadError, date)
      }
      // A non-integer row written before the integer rule existed still fails the read closed.
      const legacy = yield* sqliteFixture
      yield* Effect.sync(() =>
        legacy.sqlite.exec(`DROP TABLE sp2kp_national_prices; DROP TABLE sp2kp_national_revisions;${V2_NATIONAL_SQL}`),
      )
      yield* national(legacy, "2026-12-15", "tepung-terigu", 12724.5)
      const error = yield* Effect.flip(read(legacy))
      assert.ok(error instanceof Sp2kpReadError)
    }),
)

it.effect("does not depend on the PIHPS tables", () =>
  Effect.gen(function* () {
    const db = yield* sqliteFixture
    yield* national(db, "2026-12-15", "tepung-terigu", 12727)
    yield* Effect.sync(() => db.sqlite.exec("DROP TABLE prices_daily"))
    const result = yield* Effect.gen(function* () {
      return yield* (yield* Sp2kpReadStore).national()
    }).pipe(Effect.provide(sp2kpReadStoreLayer(db.db)))
    assert.deepStrictEqual(result.series[0]?.latest, { date: "2026-12-15", price: 12727 })
  }),
)
