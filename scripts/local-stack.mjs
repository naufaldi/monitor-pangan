#!/usr/bin/env node
// Local-only D1 + Worker + Vite stack for development and agent verification.
//   node scripts/local-stack.mjs start [--state-dir DIR] [--vite-port 3001] [--build] [--timeout 120]
//   node scripts/local-stack.mjs status [--state-dir DIR]
//   node scripts/local-stack.mjs stop [--state-dir DIR]
// Never touches remote Cloudflare resources and never deletes D1 data.
import { Clock, Data, Duration, Effect, Schedule, Schema } from "effect"
import { spawn, execFile } from "node:child_process"
import { closeSync, existsSync, openSync, readFileSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const wranglerBin = join(root, "node_modules/wrangler/bin/wrangler.js")
const viteBin = join(root, "node_modules/vite/bin/vite.js")
const WORKER_PORT = 8787 // vite.config.ts proxies /api/ and /foto/ here.
const READY_PATH = "/api/laporan?outlet=pasar&window=1&limit=20"

class StackError extends Data.TaggedError("StackError") {}
class NotReady extends Data.TaggedError("NotReady") {}

const RunFile = Schema.parseJson(
  Schema.Struct({
    stateDir: Schema.String,
    vitePort: Schema.Number,
    processes: Schema.Array(Schema.Struct({ name: Schema.Literal("worker", "vite"), pid: Schema.Number })),
  }),
)

const fail = (message) => Effect.fail(new StackError({ message }))
const say = (line) => Effect.sync(() => console.log(line))
const show = (path) => {
  const rel = relative(process.cwd(), path)
  return rel === "" ? "." : rel.startsWith("..") ? path : rel
}

const portFree = (port) =>
  Effect.async((resume) => {
    const server = createServer()
    server.once("error", () => resume(Effect.succeed(false)))
    server.listen(port, "127.0.0.1", () => server.close(() => resume(Effect.succeed(true))))
  })

const groupAlive = (pid) =>
  Effect.try(() => process.kill(-pid, 0)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

const commandOf = (pid) =>
  Effect.async((resume) => {
    execFile("ps", ["-o", "command=", "-p", String(pid)], (error, stdout) =>
      resume(Effect.succeed(error ? "" : stdout.trim())),
    )
  })

const owned = ({ name, pid }) =>
  commandOf(pid).pipe(Effect.map((command) => command.includes(name === "worker" ? wranglerBin : viteBin)))

const logTail = (path) =>
  existsSync(path) ? readFileSync(path, "utf8").trimEnd().split("\n").slice(-15).join("\n") : "(no log)"

const run = (label, command, args, log) =>
  Effect.async((resume) => {
    const fd = openSync(log, "w")
    const child = spawn(command, args, {
      cwd: root,
      stdio: ["ignore", fd, fd],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    })
    closeSync(fd)
    child.once("error", (error) => resume(fail(`${label} could not start: ${error.message}`)))
    child.once("exit", (code) =>
      resume(code === 0 ? Effect.void : fail(`${label} failed (exit ${code}). Log ${show(log)}:\n${logTail(log)}`)),
    )
  })

const startDetached = (name, args, log) =>
  Effect.sync(() => {
    const fd = openSync(log, "w")
    const child = spawn(process.execPath, args, {
      cwd: root,
      detached: true,
      stdio: ["ignore", fd, fd],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    })
    closeSync(fd)
    const state = { name, pid: child.pid, exited: null }
    child.once("exit", (code, signal) => {
      state.exited = signal ?? code
    })
    child.unref()
    return state
  })

const fetchCheck = (url, accept) =>
  Effect.tryPromise({
    try: (signal) =>
      fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]), redirect: "manual" }).then(
        (response) => response.text().then((body) => ({ response, body })),
      ),
    catch: (cause) => new NotReady({ message: `${url}: ${String(cause)}` }),
  }).pipe(
    Effect.flatMap(({ response, body }) =>
      accept(response, body)
        ? Effect.void
        : Effect.fail(new NotReady({ message: `${url}: HTTP ${response.status} ${body.slice(0, 120)}` })),
    ),
  )

const isLaporanJson = (response, body) => response.status === 200 && /^\{"rows":\[/.test(body)
const isHtml = (response) =>
  response.status === 200 && (response.headers.get("content-type") ?? "").includes("text/html")

const readinessChecks = (vitePort) => [
  fetchCheck(`http://127.0.0.1:${WORKER_PORT}${READY_PATH}`, isLaporanJson),
  fetchCheck(`http://127.0.0.1:${vitePort}/`, isHtml),
  fetchCheck(`http://127.0.0.1:${vitePort}${READY_PATH}`, isLaporanJson),
]

const ready = (vitePort) => Effect.all(readinessChecks(vitePort), { concurrency: "unbounded", discard: true })

const waitReady = (vitePort, children, timeout) =>
  Effect.gen(function* () {
    const exited = children.find((child) => child.exited !== null)
    if (exited) return yield* fail(`${exited.name} exited (${exited.exited}) before it was ready`)
    yield* ready(vitePort)
  }).pipe(
    Effect.retry({ while: (error) => error._tag === "NotReady", schedule: Schedule.spaced(Duration.millis(250)) }),
    Effect.timeoutFail({
      duration: Duration.seconds(timeout),
      onTimeout: () => new StackError({ message: `not ready after ${timeout}s` }),
    }),
  )

const paths = (stateDir) => {
  const runDir = join(stateDir, "local-stack")
  return { runDir, runFile: join(runDir, "run.json"), log: (name) => join(runDir, `${name}.log`) }
}

const readRun = (runFile) =>
  existsSync(runFile)
    ? Effect.tryPromise(() => readFile(runFile, "utf8")).pipe(
        Effect.flatMap(Schema.decodeUnknown(RunFile)),
        Effect.option,
      )
    : Effect.succeedNone

const killGroups = (processes) =>
  Effect.gen(function* () {
    const targets = []
    for (const proc of processes) {
      if (!(yield* groupAlive(proc.pid))) continue
      if (!(yield* owned(proc))) {
        yield* say(`skipped pid ${proc.pid}: it is no longer the ${proc.name} this script started`)
        continue
      }
      targets.push(proc)
      yield* Effect.try(() => process.kill(-proc.pid, "SIGTERM")).pipe(Effect.ignore)
    }
    const anyAlive = Effect.forEach(targets, (proc) => groupAlive(proc.pid)).pipe(
      Effect.map((alive) => alive.some(Boolean)),
    )
    const gone = yield* anyAlive.pipe(
      Effect.repeat({ while: (alive) => alive, schedule: Schedule.spaced(Duration.millis(100)) }),
      Effect.timeout(Duration.seconds(10)),
      Effect.option,
    )
    if (gone._tag === "None") {
      for (const proc of targets) yield* Effect.try(() => process.kill(-proc.pid, "SIGKILL")).pipe(Effect.ignore)
    }
    return targets.length
  })

const elapsed = (started) =>
  Clock.currentTimeMillis.pipe(Effect.map((now) => `${((now - started) / 1000).toFixed(1)}s`))

const urls = (vitePort) => [
  `  Vite UI:  http://localhost:${vitePort}/ (proxies /api and /foto to the Worker)`,
  `  Worker:   http://127.0.0.1:${WORKER_PORT}/ (API, D1, R2, built UI from dist/client)`,
]

const start = (options) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    const { stateDir, vitePort, timeout } = options
    const { runDir, runFile, log } = paths(stateDir)

    const previous = yield* readRun(runFile)
    if (previous._tag === "Some") {
      const alive = yield* Effect.forEach(previous.value.processes, (proc) => groupAlive(proc.pid))
      if (alive.some(Boolean)) {
        const isReady = yield* ready(previous.value.vitePort).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
        if (!isReady)
          return yield* fail(`a stack from ${show(stateDir)} is running but not ready; run stop, then start`)
        yield* say(`Already running and ready (state ${show(stateDir)}):`)
        yield* say(urls(previous.value.vitePort).join("\n"))
        return
      }
      yield* Effect.tryPromise(() => rm(runFile, { force: true }))
    }

    const ports = [
      [WORKER_PORT, "Worker"],
      [vitePort, "Vite"],
    ]
    const busy = []
    for (const [port, label] of ports) if (!(yield* portFree(port))) busy.push(`${label} port ${port}`)
    if (busy.length > 0) {
      return yield* fail(
        `${busy.join(" and ")} already in use by another process. Nothing was started or stopped.\n` +
          `Stop that process yourself, or pass --vite-port for Vite (the Worker must use ${WORKER_PORT}, which vite.config.ts proxies to).`,
      )
    }

    yield* Effect.tryPromise(() => mkdir(runDir, { recursive: true }))
    const freshDb = !existsSync(join(stateDir, "v3", "d1"))
    const setupSql = freshDb ? join(runDir, "setup.sql") : join(root, "db/schema.sql")
    if (freshDb) {
      const sql = [
        readFileSync(join(root, "db/schema.sql"), "utf8"),
        readFileSync(join(root, "data/seed.sql"), "utf8"),
      ].join("\n")
      yield* Effect.tryPromise(() => writeFile(setupSql, sql))
    }
    const build = options.build || !existsSync(join(root, "dist/client/index.html"))

    yield* Effect.all(
      [
        run(
          "D1 setup",
          process.execPath,
          [wranglerBin, "d1", "execute", "monitor-pangan", "--local", "--persist-to", stateDir, "--file", setupSql],
          log("d1"),
        ),
        build ? run("build", "pnpm", ["run", "build"], log("build")) : Effect.void,
      ],
      { concurrency: "unbounded", discard: true },
    )

    const children = [
      yield* startDetached(
        "worker",
        [wranglerBin, "dev", "--local", "--ip", "127.0.0.1", "--port", String(WORKER_PORT), "--persist-to", stateDir],
        log("worker"),
      ),
      yield* startDetached(
        "vite",
        [viteBin, "dev", "--port", String(vitePort), "--strictPort", "--host", "127.0.0.1"],
        log("vite"),
      ),
    ]
    const record = { stateDir, vitePort, processes: children.map(({ name, pid }) => ({ name, pid })) }
    yield* Effect.tryPromise(() => writeFile(runFile, JSON.stringify(record, null, 2)))

    yield* waitReady(vitePort, children, timeout).pipe(
      Effect.tapError(() =>
        Effect.gen(function* () {
          yield* killGroups(record.processes)
          yield* Effect.tryPromise(() => rm(runFile, { force: true })).pipe(Effect.ignore)
          for (const child of children)
            yield* Effect.sync(() =>
              console.error(`--- ${child.name} log (${show(log(child.name))}) ---\n${logTail(log(child.name))}`),
            )
        }),
      ),
    )

    yield* say(
      `Ready in ${yield* elapsed(started)} (state ${show(stateDir)}, D1 ${freshDb ? "created with schema and seed" : "kept; schema re-applied"}, ${build ? "built dist/client" : "reused dist/client; pass --build to rebuild"}):`,
    )
    yield* say(urls(vitePort).join("\n"))
    yield* say(`  Logs:     ${show(runDir)}/{worker,vite,d1${build ? ",build" : ""}}.log`)
    yield* say(
      `  Stop:     node scripts/local-stack.mjs stop${options.stateDirArg ? ` --state-dir ${options.stateDirArg}` : ""}`,
    )
  })

const status = ({ stateDir }) =>
  Effect.gen(function* () {
    const recorded = yield* readRun(paths(stateDir).runFile)
    if (recorded._tag === "None") return yield* fail(`not running (no stack recorded in ${show(stateDir)})`)
    const { vitePort, processes } = recorded.value
    for (const proc of processes)
      yield* say(`${proc.name} pid ${proc.pid}: ${(yield* groupAlive(proc.pid)) ? "alive" : "exited"}`)
    yield* ready(vitePort).pipe(Effect.mapError((error) => new StackError({ message: `not ready: ${error.message}` })))
    yield* say(`Ready (state ${show(stateDir)}):`)
    yield* say(urls(vitePort).join("\n"))
  })

const stop = ({ stateDir }) =>
  Effect.gen(function* () {
    const { runFile } = paths(stateDir)
    const recorded = yield* readRun(runFile)
    if (recorded._tag === "None") return yield* say(`not running (no stack recorded in ${show(stateDir)})`)
    const stopped = yield* killGroups(recorded.value.processes)
    yield* Effect.tryPromise(() => rm(runFile, { force: true }))
    const free = yield* Effect.forEach([WORKER_PORT, recorded.value.vitePort], portFree)
    yield* say(
      `Stopped ${stopped} process group(s); ports ${WORKER_PORT} and ${recorded.value.vitePort} ${free.every(Boolean) ? "are free" : "are still in use by another process"}. D1 data in ${show(stateDir)} is kept.`,
    )
  })

const program = Effect.gen(function* () {
  if (process.platform === "win32")
    return yield* fail("local-stack supports Linux and macOS; on Windows follow the README steps")
  const { values, positionals } = yield* Effect.try({
    try: () =>
      parseArgs({
        allowPositionals: true,
        options: {
          "state-dir": { type: "string" },
          "vite-port": { type: "string" },
          timeout: { type: "string" },
          build: { type: "boolean" },
        },
      }),
    catch: (cause) => new StackError({ message: String(cause) }),
  })
  const [command] = positionals
  const vitePort = Number(values["vite-port"] ?? 3001)
  const timeout = Number(values.timeout ?? 120)
  if (positionals.length !== 1 || !["start", "status", "stop"].includes(command)) {
    return yield* fail(
      "usage: node scripts/local-stack.mjs start|status|stop [--state-dir DIR] [--vite-port PORT] [--build] [--timeout SECONDS]",
    )
  }
  if (!Number.isInteger(vitePort) || vitePort < 1 || vitePort > 65535 || vitePort === WORKER_PORT)
    return yield* fail(`invalid --vite-port ${values["vite-port"]}`)
  if (!(timeout > 0)) return yield* fail(`invalid --timeout ${values.timeout}`)
  const options = {
    stateDir: resolve(values["state-dir"] ?? join(root, ".wrangler/state")),
    stateDirArg: values["state-dir"],
    vitePort,
    timeout,
    build: values.build === true,
  }
  if (command === "start") return yield* start(options)
  if (command === "status") return yield* status(options)
  return yield* stop(options)
})

Effect.runPromise(
  program.pipe(
    Effect.catchTag("StackError", (error) =>
      Effect.sync(() => {
        console.error(`local-stack: ${error.message}`)
        process.exitCode = 1
      }),
    ),
  ),
).then(() => process.exit())
