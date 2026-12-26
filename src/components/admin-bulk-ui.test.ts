import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { BulkBar, BulkConfirm, BulkResults, ExpiredBatchView } from "./AdminDesk.tsx"
import { createBulkRunner } from "./admin-bulk.ts"

const noop = () => {}

it.effect("the bulk bar always shows how many visible reports are selected", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(BulkBar, {
        total: 5,
        count: 2,
        allSelected: false,
        disabled: false,
        askingReason: false,
        note: "",
        onNote: noop,
        onToggleAll: noop,
        onClear: noop,
        onApprove: noop,
        onAskReason: noop,
        onCancelReason: noop,
        onReject: noop,
      }),
    )
    assert.include(html, "Pilih semua yang terlihat (5)")
    assert.include(html, "2 dipilih")
    assert.include(html, "Terima 2")
    assert.include(html, "Tolak 2…")
    assert.include(html, "Hapus pilihan")
  }),
)

it.effect("confirmation lists every report with the evidence that will be recorded", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(BulkConfirm, {
        action: { kind: "approve" },
        running: false,
        onConfirm: noop,
        onCancel: noop,
        targets: [
          { id: "a", evidence: "receipt" },
          { id: "b", evidence: "none" },
        ],
        labels: { a: "Beras Rp 15.500/kg · Kota Bandung", b: "Telur Rp 29.000/kg · Kota Surabaya" },
      }),
    )
    assert.include(html, "Terima 2 laporan?")
    assert.include(html, "Beras Rp 15.500/kg · Kota Bandung")
    assert.include(html, "Bukti: Struk")
    assert.include(html, "Bukti: Tanpa bukti")
    assert.include(html, "Ya, terima 2 laporan")
    const reject = renderToStaticMarkup(
      createElement(BulkConfirm, {
        action: { kind: "reject", note: "foto tidak jelas" },
        running: false,
        onConfirm: noop,
        onCancel: noop,
        targets: [{ id: "a", evidence: "receipt" }],
        labels: { a: "Beras" },
      }),
    )
    assert.include(reject, "Alasan: </span>foto tidak jelas")
    assert.notInclude(reject, "Bukti: Struk")
  }),
)

it.effect("results name each report's outcome and offer a retry only for unknown results", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(BulkResults, {
        action: { kind: "approve" },
        onRetry: noop,
        onSignIn: noop,
        onClose: noop,
        signInRequired: false,
        labels: { a: "Beras", b: "Telur", c: "Gula" },
        run: {
          sessionExpired: false,
          results: [
            { id: "a", outcome: "approved" },
            { id: "b", outcome: "conflict" },
            { id: "c", outcome: "uncertain" },
          ],
        },
      }),
    )
    assert.include(html, "Hasil: 1 diterima, 1 tidak diubah, 1 perlu dicoba lagi")
    assert.include(html, "Status sudah berubah, tidak diterapkan")
    assert.include(html, "Coba lagi 1 yang gagal")
    const expired = renderToStaticMarkup(
      createElement(BulkResults, {
        action: { kind: "reject", note: "x" },
        onRetry: noop,
        onSignIn: noop,
        onClose: noop,
        signInRequired: true,
        labels: {},
        run: {
          sessionExpired: true,
          results: [
            { id: "a", outcome: "rejected" },
            { id: "b", outcome: "skipped" },
          ],
        },
      }),
    )
    assert.include(expired, "Sesi berakhir di tengah proses")
    assert.include(expired, "Masuk lagi")
    assert.notInclude(expired, "Coba lagi")
  }),
)

it.effect("an expired batch result cannot be dismissed, so its outcome stays until the moderator signs in", () =>
  Effect.sync(() => {
    const expired = renderToStaticMarkup(
      createElement(BulkResults, {
        action: { kind: "approve" },
        onRetry: noop,
        onSignIn: noop,
        onClose: noop,
        signInRequired: true,
        labels: { a: "Beras", b: "Telur" },
        run: {
          sessionExpired: true,
          results: [
            { id: "a", outcome: "approved" },
            { id: "b", outcome: "skipped" },
          ],
        },
      }),
    )
    assert.include(expired, "Hasil: 1 diterima, 1 tidak diproses")
    assert.include(expired, "Masuk lagi")
    assert.notInclude(expired, "Tutup")
  }),
)

it.effect("a finished batch stays readable after a 401 elsewhere, offering only sign-in", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      createElement(BulkResults, {
        action: { kind: "approve" },
        onRetry: noop,
        onSignIn: noop,
        onClose: noop,
        signInRequired: true,
        labels: { a: "Beras", b: "Telur" },
        run: {
          sessionExpired: false,
          results: [
            { id: "a", outcome: "approved" },
            { id: "b", outcome: "uncertain" },
          ],
        },
      }),
    )
    assert.include(html, "Hasil: 1 diterima, 1 perlu dicoba lagi")
    assert.include(html, "Sesi berakhir. Hasil di atas sudah tercatat.")
    assert.include(html, "Masuk lagi")
    assert.notInclude(html, "Tutup")
    assert.notInclude(html, "Coba lagi 1")
  }),
)

it.effect("after the session ends, the route shows only the batch outcomes and sign-in, whatever tab was open", () =>
  Effect.gen(function* () {
    const runner = createBulkRunner((body) => Effect.succeed({ changed: body.id !== "b" }))
    runner.addLabels({ a: "Beras Rp 15.500/kg · Kota Bandung", b: "Telur Rp 29.000/kg · Kota Surabaya" })
    yield* runner.run({ kind: "approve" }, [
      { id: "a", evidence: "receipt" },
      { id: "b", evidence: "none" },
    ])
    runner.stop()
    const html = renderToStaticMarkup(createElement(ExpiredBatchView, { runner, onSignIn: noop }))
    assert.include(html, "Hasil: 1 diterima, 1 tidak diubah")
    assert.include(html, "Beras Rp 15.500/kg · Kota Bandung")
    assert.include(html, "Masuk lagi")
    for (const control of [
      "Tutup",
      "Tarik",
      "Tolak",
      "Coba lagi",
      'type="checkbox"',
      "<img",
      "Muat ulang",
      "Diterima (",
      "Menunggu (",
    ])
      assert.notInclude(html, control)
    const running = createBulkRunner(() => Effect.never)
    running.set({ phase: "running", action: { kind: "approve" }, targets: [{ id: "a", evidence: "none" }] })
    running.stop()
    const waiting = renderToStaticMarkup(createElement(ExpiredBatchView, { runner: running, onSignIn: noop }))
    assert.include(waiting, "Sesi berakhir.")
    assert.include(waiting, "Laporan berikutnya tidak dikirim")
    assert.include(waiting, "Masuk lagi")
  }),
)
