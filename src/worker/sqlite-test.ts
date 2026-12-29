import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { Effect } from "effect"
import { afterEach } from "vitest"
import { ensureMigrated, type D1Database, type D1Prepared } from "./d1-store.ts"

/** Executes the production SQL with SQLite, adapting only the D1 transport. */
const databases = new Set<DatabaseSync>()
afterEach(() => {
  for (const database of databases) database.close()
  databases.clear()
})

/** The national tables as schema version 2 created them, before the tables refused a non-integer price. */
export const V2_NATIONAL_SQL = `
CREATE TABLE sp2kp_national_prices (
  date TEXT NOT NULL,
  commodity_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),
  fetched_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  raw_ref TEXT,
  PRIMARY KEY (date, commodity_id, source_id)
);
CREATE TABLE sp2kp_national_revisions (
  date TEXT NOT NULL,
  commodity_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  price INTEGER NOT NULL CHECK (price > 0),
  fetched_at TEXT NOT NULL,
  raw_ref TEXT,
  PRIMARY KEY (date, commodity_id, source_id, revision)
);
`

export const sqliteFixture = Effect.gen(function* () {
  const sqlite = yield* Effect.sync(() => {
    const database = new DatabaseSync(":memory:")
    databases.add(database)
    return database
  })
  const prepare = (sql: string, values: SQLInputValue[] = []): D1Prepared => ({
    bind: (...bound) => prepare(sql, bound as SQLInputValue[]),
    all: <T>() => Promise.resolve({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: () => {
      const statement = sqlite.prepare(sql)
      if (statement.columns().length > 0) return Promise.resolve({ success: true, results: statement.all(...values) })
      return Promise.resolve({ meta: { changes: Number(statement.run(...values).changes) } })
    },
  })
  const db: D1Database = {
    prepare,
    batch: (statements) => {
      sqlite.exec("BEGIN")
      return Promise.all(statements.map((statement) => Promise.resolve().then(() => statement.run()))).then(
        (results) => {
          sqlite.exec("COMMIT")
          return results
        },
        (cause: unknown) => {
          sqlite.exec("ROLLBACK")
          return Promise.reject(cause)
        },
      )
    },
    exec: (sql) => Promise.resolve(sqlite.exec(sql)),
  }
  yield* ensureMigrated(db)
  const price = (
    date: string,
    region: string,
    value: number | string | null,
    commodity = "beras",
    source = "pihps",
    level = "eceran",
  ) =>
    Effect.sync(() =>
      sqlite
        .prepare(
          "INSERT OR REPLACE INTO prices_daily (date, commodity_id, region_code, price, source_id, level) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(date, commodity, region, value, source, level),
    )
  const coverage = (date: string, status: string) =>
    Effect.sync(() =>
      sqlite
        .prepare("INSERT OR REPLACE INTO source_days VALUES (?, 'pihps', ?, '2026-10-19T00:00:00Z')")
        .run(date, status),
    )
  return { db, sqlite, price, coverage }
})
