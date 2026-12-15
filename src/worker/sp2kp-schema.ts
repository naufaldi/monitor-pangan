/**
 * D1 statements for the national SP2KP tables. The same text is appended in `db/schema.sql`.
 * The tables are self-contained: no region column and no reference to a PIHPS-owned table,
 * so an SP2KP import cannot add or change a row that a PIHPS read or importer can see.
 * Commodity ids are validated against `SP2KP_COMMODITIES` when a row is planned and when it is read.
 */
const POSITIVE_INTEGER = "typeof(price) = 'integer' AND price > 0"
/**
 * `CREATE TABLE IF NOT EXISTS` cannot add a CHECK to a table that already exists, so the same rule
 * is carried onto databases created before schema version 3 by triggers. One line each: a multi-line
 * trigger body cannot be applied from a file on Cloudflare D1.
 */
const priceRule = (table: string, timing: "INSERT" | "UPDATE OF price") =>
  `CREATE TRIGGER IF NOT EXISTS ${table}_price_${timing === "INSERT" ? "insert" : "update"} BEFORE ${timing} ON ${table} WHEN typeof(NEW.price) <> 'integer' OR NEW.price <= 0 BEGIN SELECT RAISE(ABORT, '${table}.price must be a positive integer'); END`

export const SP2KP_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS sp2kp_national_prices (
  date TEXT NOT NULL,
  commodity_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (${POSITIVE_INTEGER}),
  fetched_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  raw_ref TEXT,
  PRIMARY KEY (date, commodity_id, source_id)
)`,
  `CREATE TABLE IF NOT EXISTS sp2kp_national_revisions (
  date TEXT NOT NULL,
  commodity_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  price INTEGER NOT NULL CHECK (${POSITIVE_INTEGER}),
  fetched_at TEXT NOT NULL,
  raw_ref TEXT,
  PRIMARY KEY (date, commodity_id, source_id, revision)
)`,
  `CREATE INDEX IF NOT EXISTS sp2kp_national_prices_latest ON sp2kp_national_prices (commodity_id, source_id, date)`,
  priceRule("sp2kp_national_prices", "INSERT"),
  priceRule("sp2kp_national_prices", "UPDATE OF price"),
  priceRule("sp2kp_national_revisions", "INSERT"),
  priceRule("sp2kp_national_revisions", "UPDATE OF price"),
] as const

export const SP2KP_MIGRATION_SQL = SP2KP_STATEMENTS.join(";\n")
