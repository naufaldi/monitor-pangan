# Admin sign-in and status

`/admin` is the private desk for Laporan Warga moderation and the read-only PIHPS feed status. One owner signs in with an email and a password. There is no public registration, no default password and no password reset by email: the owner re-provisions the password.

## How it works

- `POST /api/admin/session` checks the email and password against Worker secrets and sets `mp_admin`: `HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=43200` (12 hours, no sliding renewal). `DELETE` signs out, `GET` returns 204 or 401.
- The cookie is `v1.<expiry>.<nonce>.<HMAC-SHA256>`, signed with `ADMIN_SESSION_SECRET` bound to the configured email and password hash. Rotating any of the three ends every session. There is no server-side session table.
- Every `/api/admin/*` route, including `/api/admin/foto/:id` and `/api/admin/pihps-status`, needs the cookie. Writes (`POST /api/admin/decide`, sign-in, sign-out) also need an `Origin` equal to the site origin, otherwise 403.
- The password hash is PBKDF2-SHA256 with 100 000 iterations and a 16-byte salt: `pbkdf2-sha256$100000$<salt>$<hash>`. Cloudflare Workers reject PBKDF2 above 100 000 iterations, so the Worker accepts exactly this count. Use a password of at least 12 characters from a password manager.
- Sign-in attempts go through the `ADMIN_LOGIN_LIMITER` rate-limiting binding (5 per 60 seconds per client IP, counted per Cloudflare location). Credentials are checked only after the limiter allows the attempt.
- Missing or unusable configuration fails closed: sign-in answers 503 `admin_unconfigured`, every protected route answers 401, and the Worker logs `admin_auth_unconfigured` with variable names only.
- `/api/admin/pihps-status` reads `job_runs`, `source_days` and `prices_daily` only. It maps the stored `category=` note to a fixed reason and never returns raw error text. It does not fetch PIHPS, retry, or write anything.

## Variables

| Name | Kind | Value |
| --- | --- | --- |
| `ADMIN_EMAIL` | Worker secret | Owner email. Compared case-insensitively after trimming. |
| `ADMIN_PASSWORD_HASH` | Worker secret | Output of `pnpm --silent admin:credential`. |
| `ADMIN_SESSION_SECRET` | Worker secret | At least 32 random characters, e.g. `openssl rand -base64 48`. |
| `ADMIN_LOGIN_LIMITER` | Binding in `wrangler.toml` | `[[ratelimits]]`, no secret. |

`ADMIN_SECRET` (the old shared bearer key) is no longer read.

This repository is public. Never commit values, SOPS files or `.dev.vars`; keep the password in the owner's password manager.

## Provisioning (owner, on their own machine)

Run these only with separate authorization for a production configuration change:

```sh
pnpm exec wrangler secret put ADMIN_EMAIL
pnpm --silent admin:credential | pnpm exec wrangler secret put ADMIN_PASSWORD_HASH
openssl rand -base64 48 | pnpm exec wrangler secret put ADMIN_SESSION_SECRET
```

`admin:credential` prompts twice without echo, rejects passwords under 12 characters, and prints only the hash to standard output, so the pipe never shows it. To rotate the password, run the second line again.

Local development uses the same names in the gitignored `.dev.vars`. For disposable test credentials, `printf '%s' "$PASSWORD" | pnpm --silent admin:credential --stdin` reads from standard input instead of a terminal.

## Staged rollout and rollback

1. Before deploying this change, set the three secrets above. Secrets set ahead of the deploy are ignored by the current Worker, so the existing bearer desk keeps working.
2. Deploy. `wrangler deploy` creates the `ADMIN_LOGIN_LIMITER` binding from `wrangler.toml`.
3. Verify on production: `GET /api/admin/queue` without a cookie is 401; sign in at `/admin/`; the queue, history and Status PIHPS load; "Keluar" returns to the form and the queue is 401 again.
4. Roll back with `wrangler rollback` to the previous version if sign-in fails. That version still reads `ADMIN_SECRET`, so keep it until the new sign-in has worked for a few days.
5. Then delete the old key: `pnpm exec wrangler secret delete ADMIN_SECRET`.

## Troubleshooting

| Symptom | Meaning |
| --- | --- |
| "Masuk admin belum dikonfigurasi di server." (503) | A variable is missing or malformed, or the limiter binding is absent. Check `admin_auth_unconfigured` logs for the names. |
| "Terlalu banyak percobaan…" (429) | Five attempts in a minute from this IP. Wait a minute. |
| "Permintaan ditolak…" (403) | `Origin` did not match, e.g. a proxy or another site posted the form. |
| Signed out after about 12 hours, or after rotation | Expected. |
| A device was lost or a cookie may have leaked | "Keluar" only clears the cookie in that browser; a copied cookie stays valid until it expires. Rotate `ADMIN_SESSION_SECRET` to end every session at once. |
