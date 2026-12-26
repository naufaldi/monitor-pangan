import { Effect, Schema } from "effect"
import { adminPihpsStatus } from "./admin-pihps-status.ts"
import {
  AdminAuth,
  clearedSessionCookie,
  hasAdminSession,
  isSameOrigin,
  issueSession,
  sessionCookie,
  verifyCredentials,
} from "./admin-auth.ts"

const MAX_BODY = 4096
const noStore = { "cache-control": "no-store" }
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...noStore, ...headers } })
const empty = (headers: Record<string, string> = {}) =>
  new Response(null, { status: 204, headers: { ...noStore, ...headers } })

const LoginBodySchema = Schema.Struct({
  email: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(254)),
  password: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(1024)),
})

const readLogin = (request: Request) =>
  Effect.tryPromise(() => request.text()).pipe(
    Effect.filterOrFail((text) => text.length <= MAX_BODY),
    Effect.flatMap((text) => Effect.try(() => JSON.parse(text) as unknown)),
    Effect.flatMap(Schema.decodeUnknown(LoginBodySchema)),
    Effect.option,
  )

const login = Effect.fn("Admin.login")(function* (request: Request) {
  if (!isSameOrigin(request)) return json({ error: "forbidden_origin" }, 403)
  const auth = yield* AdminAuth
  if (auth.config == null || auth.limiter == null) {
    yield* Effect.logError({
      event: "admin_auth_unconfigured",
      missing: auth.limiter == null ? [...auth.missing, "ADMIN_LOGIN_LIMITER"] : auth.missing,
    })
    return json({ error: "admin_unconfigured" }, 503)
  }
  const limiter = auth.limiter
  const key = `admin-login:${request.headers.get("cf-connecting-ip") ?? "unknown"}`
  const allowed = yield* Effect.tryPromise(() => limiter.limit({ key })).pipe(
    Effect.map((outcome) => outcome.success),
    Effect.orElseSucceed(() => false),
  )
  if (!allowed) {
    yield* Effect.logWarning({ event: "admin_login", outcome: "rate_limited" })
    return json({ error: "rate_limited" }, 429, { "retry-after": "60" })
  }
  const body = yield* readLogin(request)
  if (body._tag === "None") return json({ error: "invalid" }, 400)
  const valid = yield* verifyCredentials(body.value.email, body.value.password)
  yield* Effect.logInfo({ event: "admin_login", outcome: valid ? "success" : "invalid_credentials" })
  if (!valid) return json({ error: "invalid_credentials" }, 401)
  const session = yield* issueSession().pipe(Effect.option)
  if (session._tag === "None") return json({ error: "admin_unconfigured" }, 503)
  return empty({ "set-cookie": sessionCookie(session.value) })
})

/** Session lifecycle and read-only admin status. Other `/api/admin/*` paths fall through to the report lane. */
export const handleAdmin = Effect.fn("Admin.handle")(function* (request: Request) {
  const { pathname } = new URL(request.url)
  if (pathname === "/api/admin/session") {
    switch (request.method) {
      case "GET":
        return (yield* hasAdminSession(request)) ? empty() : json({ error: "unauthorized" }, 401)
      case "POST":
        return yield* login(request)
      case "DELETE":
        if (!isSameOrigin(request)) return json({ error: "forbidden_origin" }, 403)
        return empty({ "set-cookie": clearedSessionCookie })
      default:
        return json({ error: "method" }, 405, { allow: "GET, POST, DELETE" })
    }
  }
  if (pathname === "/api/admin/pihps-status") {
    if (!(yield* hasAdminSession(request))) return json({ error: "unauthorized" }, 401)
    if (request.method !== "GET") return json({ error: "method" }, 405, { allow: "GET" })
    return json(yield* adminPihpsStatus())
  }
  return null
})
