import { Cause, DateTime, Effect, Option, Schema } from "effect"
import { DatabaseSync } from "node:sqlite"
import { parseArgs } from "node:util"
import { lstat, mkdir, readFile, readlink, stat, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, parse, sep } from "node:path"
import { timestamp } from "./pihps-scrape.mjs"
import { Sp2kpError, fetchRange, observationsFromEnvelope, planImport } from "./sp2kp-hnt.mjs"

const USAGE =
  "usage: sp2kp-cli.mjs fetch --from YYYY-MM-DD --to YYYY-MM-DD [--out-dir data/raw/sp2kp] | plan --raw <file>... --existing-db <sqlite> --out <sql> [--report <json>]"
const failure = (message) => new Sp2kpError({ message })
const io = (fn) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => failure(`filesystem: ${cause instanceof Error ? cause.message : String(cause)}`),
  })

/** Sequential keyless requests, one per variant. A refused response is still stored as evidence. */
const fetchRun = (options) =>
  Effect.gen(function* () {
    const fetchedAt = yield* timestamp
    return {
      operation: "fetch",
      ...(yield* fetchRange({
        from: options.from,
        to: options.to,
        outDir: options["out-dir"] ?? "data/raw/sp2kp",
        fetchedAt,
      })),
    }
  })

const readBaseline = (path) =>
  Effect.acquireUseRelease(
    Effect.try({
      try: () => new DatabaseSync(path, { readOnly: true }),
      catch: () => failure(`cannot open local database ${path}`),
    }),
    (db) =>
      Effect.try({
        try: () =>
          db
            .prepare("SELECT date, commodity_id, source_id, price, fetched_at, revision FROM sp2kp_national_prices")
            .all(),
        catch: () => failure("baseline database has no sp2kp_national_prices; apply db/schema.sql first"),
      }),
    (db) => Effect.sync(() => db.close()),
  )

/**
 * Where a path really lands, resolved the way the file system resolves it when the file is opened:
 * one component at a time, a symbolic link followed before the components that come after it, so
 * `link/..` is the parent of the link's target and not the parent of the link. A component that
 * does not exist ends the resolution; what follows is appended as written.
 */
const realTarget = async (path, depth = 0) => {
  if (depth > 40) throw new Error("too many symbolic links")
  const absolute = isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`
  let current = parse(absolute).root
  for (const part of absolute.split(sep)) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      current = dirname(current)
      continue
    }
    const next = join(current, part)
    let target
    try {
      target = (await lstat(next)).isSymbolicLink() ? await readlink(next) : undefined
    } catch {
      target = undefined
    }
    current =
      target === undefined
        ? next
        : await realTarget(isAbsolute(target) ? target : `${current}${sep}${target}`, depth + 1)
  }
  return current
}
/** The real path, plus the inode when a file is already there: a hard link has two names for one inode. */
const identity = async (path) => {
  const real = await realTarget(path)
  try {
    const info = await stat(real)
    return { real, inode: `${info.dev}:${info.ino}` }
  } catch {
    return { real, inode: null }
  }
}
const sameFile = async (left, right) => {
  const [a, b] = await Promise.all([identity(left), identity(right)])
  return a.real === b.real || (a.inode !== null && a.inode === b.inode)
}
const isLink = async (path) => {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch {
    return false
  }
}

/** Validate every raw file, plan against an explicit read-only baseline, write SQL and a report. Nothing is applied. */
const planRun = (options) =>
  Effect.gen(function* () {
    const rawFiles = options.raw ?? []
    const baseline = options["existing-db"]
    if (rawFiles.length === 0 || !baseline || !options.out) return yield* failure(USAGE)
    const reportPath = options.report ?? `${options.out}.report.json`
    // SQLite opens a `file:` location as a URI, which is not a name the file system check can compare. Plain paths only.
    if (/^file:/i.test(baseline))
      return yield* failure(`refusing to write: the baseline must be a plain file path, not a SQLite URI (${baseline})`)
    // Checked before anything is read or created: a mistyped path must never cost the baseline or the evidence.
    for (const output of [options.out, reportPath]) {
      for (const input of [baseline, ...rawFiles]) {
        if (yield* io(() => sameFile(output, input))) return yield* failure(`refusing to write ${output} over ${input}`)
      }
      if (yield* io(() => isLink(output)))
        return yield* failure(`refusing to write through the symbolic link ${output}`)
    }
    if (yield* io(() => sameFile(options.out, reportPath)))
      return yield* failure(`refusing to write the report over the SQL output: ${reportPath}`)
    // The planner only creates files. An existing file is never truncated, whatever name it goes by.
    for (const output of [options.out, reportPath]) {
      if ((yield* io(() => identity(output))).inode !== null)
        return yield* failure(`refusing to overwrite the existing file ${output}; remove it or choose another path`)
    }
    const now = yield* timestamp
    const observations = []
    for (const path of rawFiles) {
      const text = yield* io(() => readFile(path, "utf8"))
      const json = yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(text).pipe(
        Effect.mapError(() => failure(`raw file is not JSON: ${path}`)),
      )
      observations.push(...(yield* observationsFromEnvelope(json, now)))
    }
    const existing = yield* readBaseline(baseline)
    const { report, sql } = yield* planImport({ observations, existing })
    // Exclusive create: whatever the name resolves to, an existing file is never opened for writing.
    yield* io(() =>
      mkdir(dirname(options.out), { recursive: true }).then(() => writeFile(options.out, sql, { flag: "wx" })),
    )
    yield* io(() =>
      writeFile(reportPath, `${JSON.stringify({ ...report, raw: rawFiles, baseline, out: options.out }, null, 2)}\n`, {
        flag: "wx",
      }),
    )
    return { operation: "plan", outcome: "ok", out: options.out, report: reportPath, ...report }
  })

const program = Effect.gen(function* () {
  const [operation, ...args] = process.argv.slice(2)
  const parsed = yield* Effect.try({
    try: () =>
      parseArgs({
        args,
        options: {
          from: { type: "string" },
          to: { type: "string" },
          "out-dir": { type: "string" },
          raw: { type: "string", multiple: true },
          "existing-db": { type: "string" },
          out: { type: "string" },
          report: { type: "string" },
        },
      }),
    catch: () => failure(USAGE),
  })
  if (operation === "fetch") return yield* fetchRun(parsed.values)
  if (operation === "plan") return yield* planRun(parsed.values)
  return yield* failure(USAGE)
})

Effect.runPromise(
  Effect.gen(function* () {
    const result = yield* program.pipe(
      Effect.catchAllCause((cause) => {
        const error = Option.getOrNull(Cause.failureOption(cause))
        return Effect.succeed({
          outcome: "error",
          error: error instanceof Sp2kpError ? error.message : Cause.pretty(cause),
        })
      }),
    )
    if (result.outcome !== "ok") process.exitCode = 1
    console.log(JSON.stringify({ ...result, completedAt: DateTime.formatIso(yield* DateTime.now) }))
  }),
).catch(() => {
  console.error("sp2kp command failed")
  process.exitCode = 1
})
