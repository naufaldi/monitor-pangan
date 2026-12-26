import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

const script = path.join(import.meta.dirname, "capture-ui.mjs")

const page = (body) =>
  '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:16px sans-serif}</style></head><body>' +
  body +
  "</body></html>"
const pages = {
  "/": page(
    '<h1>Harga</h1><button id="open">Buka</button><input id="q"><p id="out"></p><script>document.getElementById("open").addEventListener("click",()=>{document.getElementById("out").textContent="Panel terbuka"});document.getElementById("q").addEventListener("input",(e)=>{document.getElementById("out").textContent="Cari: "+e.target.value});console.error("fixture console error")</script>',
  ),
  "/wide": page('<div style="width:2000px">lebar</div>'),
}

const fixtureServer = Effect.acquireRelease(
  Effect.async((resume) => {
    const server = http.createServer((req, res) => {
      const body = pages[new URL(req.url, "http://x").pathname]
      res.writeHead(body ? 200 : 404, { "content-type": "text/html" })
      res.end(body ?? page("tidak ada"))
    })
    server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)))
  }),
  (server) => Effect.sync(() => server.close()),
)

const taskDir = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "capture-ui-test-"))),
  (dir) => Effect.sync(() => fs.rmSync(dir, { recursive: true, force: true })),
)

const run = (task, screens, extra = []) =>
  Effect.async((resume) => {
    fs.writeFileSync(path.join(task, "screens.json"), JSON.stringify(screens))
    const child = spawn(process.execPath, [script, "--task", task, ...extra], { stdio: ["ignore", "pipe", "pipe"] })
    let output = ""
    child.stdout.on("data", (d) => {
      output += d
    })
    child.stderr.on("data", (d) => {
      output += d
    })
    child.on("close", (code) => resume(Effect.succeed({ code, output })))
  })

const pngSize = (file) => {
  const header = fs.readFileSync(file).subarray(16, 24)
  return { width: header.readUInt32BE(0), height: header.readUInt32BE(4) }
}

const log = (task) => JSON.parse(fs.readFileSync(path.join(task, "console-after.json"), "utf8"))

it.scopedLive(
  "captures the same page states at 1280 and 390 with steps and console errors",
  () =>
    Effect.gen(function* () {
      const server = yield* fixtureServer
      const task = yield* taskDir
      const baseUrl = "http://127.0.0.1:" + server.address().port
      const result = yield* run(
        task,
        {
          baseUrl,
          screens: [
            {
              name: "harga-terbuka",
              path: "/",
              steps: [
                { click: "#open" },
                { expectText: "Panel terbuka" },
                { fill: "#q", value: "beras" },
                { expectText: "Cari: beras" },
              ],
            },
          ],
        },
        ["--quiet", "100"],
      )
      assert.strictEqual(result.code, 0, result.output)
      assert.deepStrictEqual(pngSize(path.join(task, "harga-terbuka__desktop__after.png")).width, 1280)
      assert.deepStrictEqual(pngSize(path.join(task, "harga-terbuka__mobile__after.png")).width, 390)
      assert.ok(fs.existsSync(path.join(task, "harga-terbuka__mobile__after__step01.png")))
      assert.ok(fs.existsSync(path.join(task, "harga-terbuka__mobile__after__step03.png")))
      assert.ok(!fs.existsSync(path.join(task, "harga-terbuka__mobile__after__step02.png")))
      const entries = log(task).entries
      assert.deepStrictEqual(
        entries.map((e) => [e.viewport, e.captureError]),
        [
          ["desktop", undefined],
          ["mobile", undefined],
        ],
      )
      assert.ok(entries.every((e) => e.console.some((c) => c.type === "error" && c.text === "fixture console error")))
    }),
  60_000,
)

it.scopedLive(
  "reports a missing page, horizontal overflow and an unmet check per view",
  () =>
    Effect.gen(function* () {
      const server = yield* fixtureServer
      const task = yield* taskDir
      const baseUrl = "http://127.0.0.1:" + server.address().port
      const result = yield* run(
        task,
        {
          baseUrl,
          viewports: { mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } },
          screens: [
            { name: "hilang", path: "/hilang" },
            { name: "lebar", path: "/wide" },
            { name: "teks", path: "/", steps: [{ expectText: "tidak pernah muncul" }] },
          ],
        },
        ["--timeout", "1000", "--quiet", "100"],
      )
      assert.strictEqual(result.code, 1, result.output)
      const errors = Object.fromEntries(log(task).entries.map((e) => [e.screen, e.captureError]))
      assert.match(errors.hilang, /returned HTTP 404/)
      assert.match(errors.lebar, /1610px wider than the 390px viewport/)
      assert.match(errors.teks, /^step 1: timed out after 1000 ms waiting for text "tidak pernah muncul"/)
      assert.ok(!fs.existsSync(path.join(task, "hilang__mobile__after.png")))
      assert.deepStrictEqual(pngSize(path.join(task, "lebar__mobile__after.png")), { width: 390, height: 844 })
    }),
  60_000,
)

it.scopedLive(
  "fails before launching a browser when the app is not running",
  () =>
    Effect.gen(function* () {
      const server = yield* fixtureServer
      const port = server.address().port
      yield* Effect.async((resume) => server.close(() => resume(Effect.void)))
      const task = yield* taskDir
      const result = yield* run(task, { baseUrl: "http://127.0.0.1:" + port, screens: [{ name: "beranda" }] })
      assert.strictEqual(result.code, 3)
      assert.match(result.output, /setup error: app not reachable at http:\/\/127\.0\.0\.1:\d+/)
      assert.ok(!fs.existsSync(path.join(task, "console-after.json")))
    }),
  30_000,
)

it.scopedLive(
  "refuses a remote site unless explicitly allowed",
  () =>
    Effect.gen(function* () {
      const task = yield* taskDir
      const result = yield* run(task, { baseUrl: "https://monitor-pangan.example", screens: [{ name: "beranda" }] })
      assert.strictEqual(result.code, 2)
      assert.match(result.output, /not loopback; pass --allow-remote/)
    }),
  30_000,
)
