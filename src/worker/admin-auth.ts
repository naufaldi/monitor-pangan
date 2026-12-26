import { Context, DateTime, Effect, Layer } from "effect"
import { constantTimeEqual, derivePassword, parsePasswordHash, type PasswordHash } from "./admin-password.ts"

export const SESSION_COOKIE = "mp_admin"
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60
const SESSION_PATH = "/api/admin"
const MIN_SESSION_SECRET = 32
const SESSION_VALUE = /^v1\.(\d{1,15})\.([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/

/** Cloudflare Workers Rate Limiting binding. */
export type LoginLimiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export type AdminEnv = {
  ADMIN_EMAIL?: string
  ADMIN_PASSWORD_HASH?: string
  ADMIN_SESSION_SECRET?: string
  ADMIN_LOGIN_LIMITER?: LoginLimiter
}

type AdminConfig = {
  readonly email: string
  readonly password: PasswordHash
  /** Session secret bound to the credential, so rotating the email or password ends every session. */
  readonly signingKey: Uint8Array<ArrayBuffer>
}

export class AdminAuth extends Context.Tag("AdminAuth")<
  AdminAuth,
  {
    /** Null when any credential variable is missing or unusable; every check then fails closed. */
    readonly config: AdminConfig | null
    /** Names of unusable variables, never their values. */
    readonly missing: readonly string[]
    readonly limiter: LoginLimiter | null
  }
>() {}

const encoder = new TextEncoder()

export const normalizeEmail = (value: string): string => value.trim().toLowerCase()

const validEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value)

export const adminAuthFromEnv = (env: AdminEnv) => {
  const email = normalizeEmail(env.ADMIN_EMAIL ?? "")
  const password = parsePasswordHash(env.ADMIN_PASSWORD_HASH)
  const secret = env.ADMIN_SESSION_SECRET ?? ""
  const missing = [
    validEmail(email) ? null : "ADMIN_EMAIL",
    password == null ? "ADMIN_PASSWORD_HASH" : null,
    secret.length < MIN_SESSION_SECRET ? "ADMIN_SESSION_SECRET" : null,
  ].filter((name): name is string => name != null)
  const config: AdminConfig | null =
    password == null || missing.length > 0
      ? null
      : { email, password, signingKey: encoder.encode(`${secret}\u0000${email}\u0000${env.ADMIN_PASSWORD_HASH}`) }
  return Layer.succeed(AdminAuth, { config, missing, limiter: env.ADMIN_LOGIN_LIMITER ?? null })
}

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
const fromBase64Url = (value: string) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/") + "="), (char) => char.charCodeAt(0))
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

const hmacKey = (material: Uint8Array<ArrayBuffer>) =>
  Effect.tryPromise(() =>
    crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]),
  )

/** True only for the configured email and password. Derives once either way so timing does not reveal which part failed. */
export const verifyCredentials = Effect.fn("AdminAuth.verify")(function* (email: string, password: string) {
  const auth = yield* AdminAuth
  if (auth.config == null) return false
  const derived = yield* derivePassword(password, auth.config.password.salt).pipe(Effect.option)
  const emailMatches = constantTimeEqual(encoder.encode(normalizeEmail(email)), encoder.encode(auth.config.email))
  const passwordMatches = derived._tag === "Some" && constantTimeEqual(derived.value, auth.config.password.hash)
  return emailMatches && passwordMatches
})

/** `v1.<expiry ms>.<nonce>.<HMAC-SHA256>`. No server-side state; expiry and signature carry the session. */
export const issueSession = Effect.fn("AdminAuth.issue")(function* () {
  const auth = yield* AdminAuth
  if (auth.config == null) return yield* Effect.fail("unconfigured" as const)
  const now = yield* DateTime.now
  const nonce = yield* Effect.sync(() => hex(crypto.getRandomValues(new Uint8Array(16))))
  const payload = `v1.${now.epochMillis + SESSION_MAX_AGE_SECONDS * 1000}.${nonce}`
  const key = yield* hmacKey(auth.config.signingKey)
  const signature = yield* Effect.tryPromise(() => crypto.subtle.sign("HMAC", key, encoder.encode(payload)))
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`
})

export const sessionCookie = (value: string) =>
  `${SESSION_COOKIE}=${value}; Path=${SESSION_PATH}; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SECONDS}`

export const clearedSessionCookie = `${SESSION_COOKIE}=; Path=${SESSION_PATH}; HttpOnly; Secure; SameSite=Strict; Max-Age=0`

const readSessionCookie = (request: Request): string | null => {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=")
    if (name === SESSION_COOKIE) return rest.join("=")
  }
  return null
}

/** Signed, unexpired, and issued for the current credential. Any parsing or crypto failure is false. */
export const hasAdminSession = Effect.fn("AdminAuth.session")(function* (request: Request) {
  const auth = yield* AdminAuth
  const value = readSessionCookie(request)
  const match = value == null ? null : SESSION_VALUE.exec(value)
  if (auth.config == null || match == null) return false
  const expiry = Number(match[1])
  const now = yield* DateTime.now
  if (expiry <= now.epochMillis || expiry > now.epochMillis + SESSION_MAX_AGE_SECONDS * 1000) return false
  const config = auth.config
  return yield* Effect.gen(function* () {
    const key = yield* hmacKey(config.signingKey)
    const signature = fromBase64Url(match[3] ?? "")
    if (toBase64Url(signature) !== match[3]) return false
    return yield* Effect.tryPromise(() =>
      crypto.subtle.verify("HMAC", key, signature, encoder.encode(`v1.${match[1]}.${match[2]}`)),
    )
  }).pipe(Effect.orElseSucceed(() => false))
})

export const requireAdmin = (request: Request) =>
  hasAdminSession(request).pipe(Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail("unauthorized" as const))))

/** Browsers send Origin on every cross-site or same-site POST/DELETE; a missing or foreign one is refused. */
export const isSameOrigin = (request: Request): boolean => request.headers.get("origin") === new URL(request.url).origin
