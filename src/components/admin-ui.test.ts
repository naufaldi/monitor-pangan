import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AdminLogin } from "./AdminLogin.tsx"
import { PendingDetails } from "./AdminDesk.tsx"
import { pihpsFailureCopy, signInFailureCopy } from "./admin-copy.ts"

it.effect("the sign-in form shows labelled email and password fields that stay 16px on phones", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(createElement(AdminLogin, { notice: null, onSignedIn: () => {} }))
    assert.include(html, ">Email</label>")
    assert.include(html, ">Kata sandi</label>")
    assert.include(html, 'type="email"')
    assert.include(html, 'autoComplete="username"')
    assert.include(html, 'autoComplete="current-password"')
    assert.strictEqual((html.match(/text-base md:text-sm/g) ?? []).length, 2)
    assert.include(html, "Tidak ada pendaftaran publik")
    assert.notInclude(html, "Kunci tinjauan")
  }),
)

it.effect("an expired session explains why the form is back", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(createElement(AdminLogin, { notice: "expired", onSignedIn: () => {} }))
    assert.include(html, "Sesi berakhir. Masuk lagi untuk melanjutkan.")
  }),
)

it.effect("sign-in failures get distinct messages without revealing which credential was wrong", () =>
  Effect.sync(() => {
    assert.strictEqual(signInFailureCopy(401), "Email atau kata sandi salah.")
    assert.strictEqual(signInFailureCopy(400), signInFailureCopy(401))
    assert.include(signInFailureCopy(429), "satu menit")
    assert.include(signInFailureCopy(503), "belum dikonfigurasi")
    assert.include(signInFailureCopy(0), "tidak dapat dihubungi")
  }),
)

it.effect("PIHPS failure reasons are fixed safe sentences", () =>
  Effect.sync(() => {
    for (const reason of ["fetch", "decode", "store", "unexpected", "unknown"] as const) {
      const copy = pihpsFailureCopy(reason)
      assert.isAbove(copy.length, 10)
      assert.notMatch(copy, /https?:|Error|SELECT/)
    }
  }),
)

it.effect("an expired pending photo is explained in the queue instead of shown", () =>
  Effect.sync(() => {
    const item = {
      id: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
      commodityId: "beras",
      outlet: "pasar" as const,
      price: 16000,
      placeCode: "3273",
      seenOn: "2026-11-10",
      alias: "Contoh A",
      submittedAt: "2026-11-10T03:00:00.000Z",
      pihpsPrice: null,
    }
    const expired = renderToStaticMarkup(
      createElement(PendingDetails, {
        item: { ...item, photoKey: `pending/${item.id}.jpg`, photoExpired: true },
        onReject: () => {},
      }),
    )
    assert.include(expired, "Foto kedaluwarsa.")
    assert.include(expired, "30 hari sejak laporan dikirim")
    assert.include(expired, "tetap bisa diterima atau ditolak")
    assert.notInclude(expired, "Tanpa foto")
    const open = renderToStaticMarkup(
      createElement(PendingDetails, {
        item: { ...item, photoKey: `pending/${item.id}.jpg`, photoExpired: false },
        onReject: () => {},
      }),
    )
    assert.notInclude(open, "kedaluwarsa")
    const none = renderToStaticMarkup(
      createElement(PendingDetails, { item: { ...item, photoKey: null, photoExpired: false }, onReject: () => {} }),
    )
    assert.include(none, "Tanpa foto")
    assert.notInclude(none, "kedaluwarsa")
  }),
)
