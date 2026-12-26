import { Data, Effect } from "effect"

/** Cloudflare Workers reject PBKDF2 above 100 000 iterations, so the stored hash pins this exact count. */
export const PBKDF2_ITERATIONS = 100_000
const SALT_BYTES = 16
const HASH_BYTES = 32
const PREFIX = "pbkdf2-sha256"

export class PasswordDeriveError extends Data.TaggedError("PasswordDeriveError")<{}> {}

export type PasswordHash = {
  readonly salt: Uint8Array<ArrayBuffer>
  readonly hash: Uint8Array<ArrayBuffer>
}

const fromBase64 = (value: string | undefined): Uint8Array<ArrayBuffer> | null => {
  if (value == null || value.length === 0 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    return null
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

/** `pbkdf2-sha256$100000$<salt>$<hash>`, base64. Anything else is not a usable credential. */
export const parsePasswordHash = (value: string | undefined): PasswordHash | null => {
  const parts = (value ?? "").split("$")
  if (parts.length !== 4 || parts[0] !== PREFIX || parts[1] !== String(PBKDF2_ITERATIONS)) return null
  const salt = fromBase64(parts[2])
  const hash = fromBase64(parts[3])
  if (salt == null || hash == null || salt.length < SALT_BYTES || hash.length !== HASH_BYTES) return null
  return { salt, hash }
}

export const derivePassword = (password: string, salt: Uint8Array<ArrayBuffer>) =>
  Effect.tryPromise({
    try: () =>
      crypto.subtle
        .importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"])
        .then((key) =>
          crypto.subtle.deriveBits(
            { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
            key,
            HASH_BYTES * 8,
          ),
        ),
    catch: () => new PasswordDeriveError(),
  }).pipe(Effect.map((bits) => new Uint8Array(bits)))

/** New random salt per call. Used by the provisioning script; the Worker only verifies. */
export const hashPassword = (password: string) =>
  Effect.gen(function* () {
    const salt = yield* Effect.sync(() => crypto.getRandomValues(new Uint8Array(SALT_BYTES)))
    const hash = yield* derivePassword(password, salt)
    return `${PREFIX}$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`
  })

/** Compares every byte regardless of where the first difference is. */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  const length = Math.max(left.length, right.length, 1)
  let diff = left.length ^ right.length
  for (let index = 0; index < length; index++) diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
  return diff === 0
}
