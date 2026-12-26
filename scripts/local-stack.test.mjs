import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { execFile } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

const script = join(import.meta.dirname, "local-stack.mjs")

const runScript = (args) =>
  Effect.async((resume) => {
    execFile(process.execPath, [script, ...args], { timeout: 20_000 }, (error, stdout, stderr) =>
      resume(Effect.succeed({ code: error ? error.code : 0, stdout, stderr })),
    )
  })

const stateDir = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "local-stack-test-"))),
  (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
)

const foreignListener = Effect.acquireRelease(
  Effect.async((resume) => {
    const server = createServer((_request, response) => response.end("foreign"))
    server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)))
  }),
  (server) =>
    Effect.async((resume) => {
      server.close(() => resume(Effect.void))
    }),
)

const get = (port) => Effect.promise(() => fetch(`http://127.0.0.1:${port}/`).then((response) => response.text()))

it.scopedLive("start refuses a port owned by another process and leaves that process serving", () =>
  Effect.gen(function* () {
    const dir = yield* stateDir
    const server = yield* foreignListener
    const port = server.address().port

    const result = yield* runScript(["start", "--state-dir", dir, "--vite-port", String(port)])

    assert.strictEqual(result.code, 1)
    assert.include(
      result.stderr,
      `Vite port ${port} already in use by another process. Nothing was started or stopped.`,
    )
    assert.strictEqual(yield* get(port), "foreign")
    assert.isFalse(existsSync(join(dir, "local-stack", "run.json")))
    assert.isFalse(existsSync(join(dir, "v3")))
  }),
)

it.scopedLive("stop without a recorded stack reports not running and succeeds", () =>
  Effect.gen(function* () {
    const dir = yield* stateDir

    const result = yield* runScript(["stop", "--state-dir", dir])

    assert.strictEqual(result.code, 0)
    assert.include(result.stdout, `not running (no stack recorded in ${dir})`)
  }),
)
