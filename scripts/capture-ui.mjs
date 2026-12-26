#!/usr/bin/env node
// Capture matched 390/1280 screenshots of the local app with the installed Chrome, no extra packages.
// Reads a faldi-verify screens.json and writes <screen>__<viewport>__<phase>.png, step shots and
// console-<phase>.json into the task folder. See docs/operations/ui-capture.md.
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

const USAGE =
  "node scripts/capture-ui.mjs --task <dir> [--phase before|after] [--config <screens.json>] [--base-url <url>] [--only a,b] [--block-external] [--read-only] [--allow-remote] [--timeout <ms>] [--quiet <ms>] [--settle <ms>] [--concurrency <n>]"
const DEFAULT_VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
}
const MAX_HEIGHT = 16000
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])
const KEYS = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
}

const QUIET_PROBE =
  '(() => { const mark = () => { window.__captureLastBusy = performance.now() }; mark(); new MutationObserver(mark).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); try { new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__captureLastBusy = Math.max(window.__captureLastBusy, e.startTime + e.duration) }).observe({ type: "longtask", buffered: true }) } catch {} })()'

class Usage extends Error {}
class Setup extends Error {}

const parseArgs = (argv) => {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) throw new Usage("unexpected argument " + argv[i])
    const key = argv[i].slice(2)
    out[key] = argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[++i] : true
  }
  return out
}

const segment = (kind, value) => {
  const v = String(value)
  if (!SEGMENT.test(v) || v.includes("..") || v.includes("__"))
    throw new Usage(kind + ' name must use letters, digits, ".", "_", "-" (no "__" or ".."): ' + v)
  return v
}

const isLoopback = (url) => LOOPBACK.has(url.hostname)

export const loadPlan = (args) => {
  if (typeof args.task !== "string") throw new Usage("--task <dir> is required")
  const phase = args.phase ?? "after"
  if (phase !== "before" && phase !== "after") throw new Usage("--phase must be before or after")
  const configPath = typeof args.config === "string" ? args.config : path.join(args.task, "screens.json")
  let config
  try {
    config = JSON.parse(fs.readFileSync(configPath, "utf8"))
  } catch (e) {
    throw new Usage("cannot read " + configPath + ": " + e.message)
  }
  if (!Array.isArray(config.screens) || config.screens.length === 0)
    throw new Usage(configPath + ' needs a non-empty "screens" array')
  const rawBase = typeof args["base-url"] === "string" ? args["base-url"] : config.baseUrl
  let baseUrl
  try {
    baseUrl = new URL(rawBase)
  } catch {
    throw new Usage("baseUrl is missing or invalid: " + rawBase)
  }
  if (!isLoopback(baseUrl) && !args["allow-remote"])
    throw new Usage("baseUrl " + baseUrl.origin + " is not loopback; pass --allow-remote to capture a remote site")
  const viewports = Object.entries(config.viewports ?? DEFAULT_VIEWPORTS).map(([name, vp]) => {
    segment("viewport", name)
    if (!(vp.width > 0 && vp.height > 0)) throw new Usage("viewport " + name + " needs width and height")
    return { name, ...vp }
  })
  const only = typeof args.only === "string" ? new Set(args.only.split(",")) : null
  const screens = config.screens.filter((s) => !only || only.has(s.name))
  if (only && screens.length === 0) throw new Usage("--only matched no screen")
  for (const s of screens) {
    segment("screen", s.name)
    for (const step of s.steps ?? []) {
      const kinds = ["click", "fill", "press", "goto", "waitFor", "wait", "expectText", "expectUrl"].filter(
        (k) => k in step,
      )
      if (kinds.length !== 1)
        throw new Usage("screen " + s.name + ": each step needs exactly one action, got " + JSON.stringify(step))
      if (step.press && !KEYS[step.press] && String(step.press).length !== 1)
        throw new Usage("screen " + s.name + ": unsupported key " + step.press)
    }
  }
  return {
    task: args.task,
    phase,
    baseUrl,
    viewports,
    screens,
    blockExternal: Boolean(args["block-external"] ?? config.blockExternal),
    readOnly: Boolean(args["read-only"] ?? config.readOnly),
    timeout: Number(args.timeout ?? config.timeout ?? 30000),
    settle: Number(args.settle ?? config.settle ?? 0),
    quiet: Number(args.quiet ?? config.quiet ?? 500),
    concurrency: Number(args.concurrency ?? config.concurrency ?? 2),
  }
}

const browserCandidates = () => {
  const list = [process.env.CHROME_PATH]
  if (process.platform === "darwin") {
    list.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    )
  } else if (process.platform === "win32") {
    for (const root of [process.env["PROGRAMFILES"], process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]) {
      if (root) list.push(path.join(root, "Google", "Chrome", "Application", "chrome.exe"))
    }
  } else {
    list.push(
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    )
  }
  return list.filter(Boolean)
}

const findBrowser = () => {
  const found = browserCandidates().find((p) => fs.existsSync(p))
  if (!found) throw new Setup("no Chrome or Chromium found; set CHROME_PATH to a local browser binary")
  return found
}

const preflight = (baseUrl) =>
  new Promise((resolve, reject) => {
    const port = Number(baseUrl.port || (baseUrl.protocol === "https:" ? 443 : 80))
    const socket = net.connect({ host: baseUrl.hostname.replace(/^\[|\]$/g, ""), port, timeout: 5000 })
    const fail = (reason) => {
      socket.destroy()
      reject(new Setup("app not reachable at " + baseUrl.origin + " (" + reason + "); start it first, e.g. pnpm dev"))
    }
    socket.once("connect", () => {
      socket.end()
      resolve()
    })
    socket.once("timeout", () => fail("timed out"))
    socket.once("error", (e) => fail(e.code ?? e.message))
  })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const grace = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref())

const launch = async (binary) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "capture-ui-"))
  const child = spawn(
    binary,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--mute-audio",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  )
  const exited = new Promise((resolve) => child.once("exit", resolve))
  const endpoint = await new Promise((resolve, reject) => {
    let buf = ""
    const timer = setTimeout(() => reject(new Setup("browser did not start within 20 s: " + binary)), 20000)
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(new Setup("cannot start " + binary + ": " + e.message))
    })
    child.on("exit", (code) => {
      clearTimeout(timer)
      reject(new Setup("browser exited with code " + code + " before it was ready"))
    })
    child.stderr.on("data", (d) => {
      buf += d
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf)
      if (m) {
        clearTimeout(timer)
        resolve(m[1])
      }
    })
  })
  const ws = new WebSocket(endpoint)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Setup("cannot connect to the browser"))
  })
  let id = 0
  const pending = new Map()
  const listeners = new Set()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    } else if (msg.method) {
      for (const fn of listeners) fn(msg)
    }
  }
  let lost = null
  const lose = (reason) => {
    lost ??= new Error("browser connection lost: " + reason)
    for (const { reject } of pending.values()) reject(lost)
    pending.clear()
  }
  ws.onclose = () => lose("DevTools socket closed")
  child.on("exit", (code, signal) => lose("browser exited (" + (signal ?? code) + ")"))
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (lost) return reject(lost)
      const n = ++id
      pending.set(n, { resolve, reject })
      ws.send(JSON.stringify({ id: n, method, params, sessionId }))
    })
  const close = async () => {
    await Promise.race([send("Browser.close").catch(() => {}), grace(2000)])
    await Promise.race([exited, grace(3000)])
    ws.close()
    child.kill()
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  return { send, listeners, close }
}

const openPage = async (browser, plan, vp, entry) => {
  // A window per view lets parallel views render and take input; one shared context keeps the HTTP cache warm.
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true })
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true })
  const send = (method, params) => browser.send(method, params, sessionId)
  const inflight = new Map()
  let lastActivity = performance.now()
  let docStatus = null
  let docRequest = null
  const listener = (msg) => {
    if (msg.sessionId !== sessionId) return
    const p = msg.params
    switch (msg.method) {
      case "Network.requestWillBeSent":
        inflight.set(p.requestId, p.request.url)
        lastActivity = performance.now()
        if (p.type === "Document" && p.frameId === targetId) docRequest = p.requestId
        break
      case "Network.responseReceived":
        if (p.requestId === docRequest) docStatus = p.response.status
        if (p.response.status >= 500) entry.failedRequests.push({ url: p.response.url, status: p.response.status })
        break
      case "Network.loadingFinished":
        inflight.delete(p.requestId)
        lastActivity = performance.now()
        break
      case "Network.loadingFailed":
        if (!p.canceled && p.blockedReason === undefined && p.errorText !== "net::ERR_BLOCKED_BY_CLIENT")
          entry.failedRequests.push({ url: inflight.get(p.requestId), error: p.errorText })
        if (p.requestId === docRequest) docStatus = p.errorText
        inflight.delete(p.requestId)
        lastActivity = performance.now()
        break
      case "Runtime.consoleAPICalled":
        if (p.type === "error" || p.type === "warning")
          entry.console.push({
            type: p.type === "warning" ? "warning" : "error",
            text: p.args.map((a) => a.value ?? a.description ?? "").join(" "),
          })
        break
      case "Runtime.exceptionThrown":
        entry.pageErrors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)
        break
      case "Log.entryAdded":
        if (p.entry.level === "error" && p.entry.source !== "network")
          entry.console.push({ type: "error", text: p.entry.text })
        break
      case "Fetch.requestPaused": {
        const url = new URL(p.request.url)
        const external =
          plan.blockExternal && /^https?:$/.test(url.protocol) && url.origin !== plan.baseUrl.origin && !isLoopback(url)
        const write = plan.readOnly && !["GET", "HEAD", "OPTIONS"].includes(p.request.method)
        if (external || write) {
          entry.blocked.push({
            method: p.request.method,
            url: url.origin + url.pathname,
            reason: write ? "read-only" : "external",
          })
          send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {})
        } else {
          send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {})
        }
        break
      }
    }
  }
  browser.listeners.add(listener)
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Network.enable"), send("Log.enable")])
  await send("Page.addScriptToEvaluateOnNewDocument", { source: QUIET_PROBE })
  if (plan.blockExternal || plan.readOnly) await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] })
  await send("Emulation.setDeviceMetricsOverride", {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.deviceScaleFactor ?? 1,
    mobile: Boolean(vp.isMobile),
  })
  if (vp.hasTouch) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })

  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (label, check) => {
    const end = performance.now() + plan.timeout
    while (performance.now() < end) {
      try {
        if (await check()) return
      } catch (e) {
        // A reload (for example Vite re-optimizing dependencies) destroys the page context; keep waiting.
        if (!/context|navigated|Target closed/i.test(e.message)) throw e
      }
      await sleep(100)
    }
    throw new Error("timed out after " + plan.timeout + " ms waiting for " + label)
  }
  const settle = async () => {
    await until(
      "network idle, a quiet DOM, finished animations and an idle main thread",
      async () =>
        inflight.size === 0 &&
        performance.now() - lastActivity > plan.quiet &&
        (await evaluate(
          "new Promise((resolve) => setTimeout(() => resolve(performance.now() - (window.__captureLastBusy ?? 0) > " +
            plan.quiet +
            ' && document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)), 0))',
        )),
    )
    await until("fonts", () => evaluate("document.fonts ? document.fonts.ready.then(() => true) : true"))
    await sleep(plan.settle)
  }
  const goto = async (target) => {
    const url = new URL(target, plan.baseUrl)
    docStatus = null
    docRequest = null
    const loaded = new Promise((resolve) => {
      const fn = (msg) => {
        if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") {
          browser.listeners.delete(fn)
          resolve()
        }
      }
      browser.listeners.add(fn)
    })
    const nav = await send("Page.navigate", { url: url.toString() })
    if (nav.errorText) throw new Error("navigation to " + url.pathname + url.search + " failed: " + nav.errorText)
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("timed out after " + plan.timeout + " ms loading " + url.pathname)),
        plan.timeout,
      )
    })
    await Promise.race([loaded, timeout]).finally(() => clearTimeout(timer))
    if (typeof docStatus === "number" && docStatus >= 400)
      throw new Error("navigation to " + url.pathname + url.search + " returned HTTP " + docStatus)
    if (typeof docStatus === "string")
      throw new Error("navigation to " + url.pathname + url.search + " failed: " + docStatus)
    await settle()
  }
  const visible = (selector) =>
    "var el = document.querySelector(" +
    JSON.stringify(selector) +
    '); var r = el && el.getBoundingClientRect(); !!(r && r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden")'
  const waitVisible = (selector) => until("visible " + selector, () => evaluate(visible(selector)))
  const center = async (selector) => {
    await waitVisible(selector)
    return evaluate(
      "(() => { var el = document.querySelector(" +
        JSON.stringify(selector) +
        '); el.scrollIntoView({ block: "center", inline: "center" }); var r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()',
    )
  }
  const press = async (key) => {
    const def = KEYS[key] ?? { key, code: "", keyCode: key.toUpperCase().charCodeAt(0), text: key }
    const base = { key: def.key ?? key, code: def.code, windowsVirtualKeyCode: def.keyCode }
    await send("Input.dispatchKeyEvent", { type: def.text ? "keyDown" : "rawKeyDown", ...base, text: def.text })
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base })
  }
  const step = async (s) => {
    if ("goto" in s) return goto(s.goto)
    if ("wait" in s) return sleep(Number(s.wait))
    if ("waitFor" in s) return waitVisible(s.waitFor)
    if ("expectText" in s)
      return until("text " + JSON.stringify(s.expectText), () =>
        evaluate("document.body.innerText.includes(" + JSON.stringify(s.expectText) + ")"),
      )
    if ("expectUrl" in s)
      return until("URL containing " + s.expectUrl, () =>
        evaluate("location.href.includes(" + JSON.stringify(s.expectUrl) + ")"),
      )
    if ("click" in s) {
      const { x, y } = await center(s.click)
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 })
    }
    if ("fill" in s) {
      await waitVisible(s.fill)
      await evaluate(
        "(() => { var el = document.querySelector(" +
          JSON.stringify(s.fill) +
          '); el.focus(); el.select ? el.select() : document.execCommand("selectAll") })()',
      )
      if (s.value) await send("Input.insertText", { text: String(s.value) })
      else await press("Backspace")
    }
    if ("press" in s) await press(s.press)
    await settle()
  }
  const metrics = (height) =>
    send("Emulation.setDeviceMetricsOverride", {
      width: vp.width,
      height,
      deviceScaleFactor: vp.deviceScaleFactor ?? 1,
      mobile: Boolean(vp.isMobile),
    })
  const contentHeight = async () =>
    Math.min(
      MAX_HEIGHT,
      Math.max(vp.height, Math.ceil((await send("Page.getLayoutMetrics")).cssContentSize.height || 0)),
    )
  const shoot = async (file, { restore, grow = true }) => {
    let height = grow ? await contentHeight() : vp.height
    let grown = vp.height
    // Grow the viewport to the full page and let resize-driven renders finish before capturing.
    for (let i = 0; i < 3 && height > grown; i++) {
      grown = Math.min(height, MAX_HEIGHT)
      await metrics(grown)
      await settle()
      height = await contentHeight()
    }
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      clip: { x: 0, y: 0, width: vp.width, height: grown, scale: 1 },
    })
    fs.writeFileSync(file, Buffer.from(data, "base64"))
    if (restore && grown > vp.height) {
      await metrics(vp.height)
      await settle()
    }
  }
  const overflow = () => evaluate("Math.max(0, document.documentElement.scrollWidth - " + vp.width + ")")
  const close = async () => {
    browser.listeners.delete(listener)
    await browser.send("Target.closeTarget", { targetId }).catch(() => {})
  }
  return { goto, step, shoot, overflow, close }
}

export const capture = async (plan, log = console.log) => {
  const binary = findBrowser()
  await preflight(plan.baseUrl)
  fs.mkdirSync(plan.task, { recursive: true })
  const browser = await launch(binary)
  const entries = []
  const files = []
  let failed = 0
  try {
    const jobs = []
    for (const screen of plan.screens) {
      if (screen.gap) {
        log("skip " + screen.name + ": scoped gap (" + screen.gap + ")")
        continue
      }
      if (plan.phase === "before" && String(screen.before ?? "").startsWith("n/a")) {
        log("skip before: " + screen.name + " (" + screen.before + ")")
        continue
      }
      for (const vp of plan.viewports) if (!screen.gaps?.[vp.name]) jobs.push({ screen, vp })
    }
    const view = async ({ screen, vp }) => {
      const entry = {
        screen: screen.name,
        viewport: vp.name,
        source: "capture-ui",
        console: [],
        pageErrors: [],
        failedRequests: [],
        blocked: [],
      }
      const shot = (n) =>
        path.join(
          plan.task,
          screen.name + "__" + vp.name + "__" + plan.phase + (n ? "__step" + String(n).padStart(2, "0") : "") + ".png",
        )
      const page = await openPage(browser, plan, vp, entry)
      let n = 0
      try {
        await page.goto(screen.path ?? "/")
        for (const s of screen.steps ?? []) {
          n += 1
          await page.step(s)
          if (!("expectText" in s || "expectUrl" in s)) {
            await page.shoot(shot(n), { restore: true })
            files.push(shot(n))
          }
        }
        const extra = await page.overflow()
        // An overflowing mobile page zooms out as it grows, so capture only the viewport.
        await page.shoot(shot(), { restore: false, grow: extra === 0 || Boolean(screen.allowOverflow) })
        files.push(shot())
        if (extra > 0 && !screen.allowOverflow)
          throw new Error("page is " + extra + "px wider than the " + vp.width + "px viewport (horizontal overflow)")
        log("ok   " + shot())
      } catch (e) {
        failed += 1
        entry.captureError = (n ? "step " + n + ": " : "") + String(e.message ?? e)
        log("FAIL " + screen.name + "/" + vp.name + ": " + entry.captureError)
      }
      await page.close()
      return entry
    }
    // Views are independent tabs, so a small pool overlaps their network and settle waits.
    const results = new Array(jobs.length)
    let next = 0
    const worker = async () => {
      while (next < jobs.length) {
        const i = next++
        results[i] = await view(jobs[i])
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, Math.min(plan.concurrency, jobs.length)) }, worker))
    entries.push(...results)
  } finally {
    await browser.close()
  }
  const record = {
    phase: plan.phase,
    at: new Date().toISOString(),
    source: "capture-ui",
    baseUrl: plan.baseUrl.origin,
    blockExternal: plan.blockExternal,
    readOnly: plan.readOnly,
    entries,
  }
  fs.writeFileSync(path.join(plan.task, "console-" + plan.phase + ".json"), JSON.stringify(record, null, 2))
  const errors = entries.reduce(
    (sum, e) =>
      sum + e.console.filter((c) => c.type === "error").length + e.pageErrors.length + e.failedRequests.length,
    0,
  )
  const blocked = entries.reduce((sum, e) => sum + e.blocked.length, 0)
  log("\n" + files.length + " screenshots in " + plan.task + (failed ? ", " + failed + " view(s) failed" : ""))
  log(
    errors +
      " console/page/network errors, " +
      blocked +
      " blocked requests -> " +
      path.join(plan.task, "console-" + plan.phase + ".json"),
  )
  log("Open every screenshot before using it as evidence.")
  return { failed, files, errors }
}

const main = async () => {
  let plan
  try {
    const args = parseArgs(process.argv.slice(2))
    if (args.help) {
      console.log(USAGE)
      return 0
    }
    plan = loadPlan(args)
    const { failed } = await capture(plan)
    return failed ? 1 : 0
  } catch (e) {
    if (e instanceof Usage) {
      console.error("usage error: " + e.message + "\n" + USAGE)
      return 2
    }
    if (e instanceof Setup) {
      console.error("setup error: " + e.message)
      return 3
    }
    console.error("capture error: " + (e.stack ?? e))
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  process.exitCode = await main()
