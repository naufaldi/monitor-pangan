import { useEffect, useState, useSyncExternalStore } from "react"
import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { Button, PageHeader, PageShell, StatusMessage } from "@monitor-pangan/ui"
import { AdminDesk, ExpiredBatchView } from "#/components/AdminDesk.tsx"
import { bulkLock, createBulkRunner } from "#/components/admin-bulk.ts"
import { AdminLogin } from "#/components/AdminLogin.tsx"
import { PihpsAdminPanel } from "#/components/PihpsAdminPanel.tsx"
import type { SignedOutNotice } from "#/components/admin-copy.ts"
import { fetchAdminSession, postDecisionResult, signOut } from "#/data/laporan-client.ts"

export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Tinjauan laporan" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AdminPage,
})

type Session =
  | { status: "checking" }
  | { status: "signedOut"; notice: SignedOutNotice }
  | { status: "signedIn" }
  | { status: "expiredWithResult" }

function AdminPage() {
  const [session, setSession] = useState<Session>({ status: "checking" })
  const [signingOut, setSigningOut] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)

  useEffect(() => {
    let live = true
    void Effect.runPromise(
      fetchAdminSession().pipe(
        Effect.match({
          onFailure: () => live && setSession({ status: "signedOut", notice: "unavailable" }),
          onSuccess: (active) =>
            live && setSession(active ? { status: "signedIn" } : { status: "signedOut", notice: null }),
        }),
      ),
    )
    return () => {
      live = false
    }
  }, [])

  // One batch owner per sign-in. Every admin 401 lands in expire(): with a batch running or on screen, the desk,
  // status panel and history are replaced by the batch result and "Masuk lagi"; otherwise straight to sign-in.
  const [runner, setRunner] = useState(() => createBulkRunner((body) => postDecisionResult(body)))
  const { bulk } = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot)
  const signIn = () => {
    runner.stop()
    setRunner(createBulkRunner((body) => postDecisionResult(body)))
    setSession({ status: "signedOut", notice: "expired" })
  }
  const expire = () => {
    runner.stop()
    if (bulkLock(runner.getSnapshot().bulk).holdsResult) setSession({ status: "expiredWithResult" })
    else signIn()
  }

  switch (session.status) {
    case "checking":
      return (
        <PageShell className="max-w-md">
          <StatusMessage tone="loading" title="Memeriksa sesi…" />
        </PageShell>
      )
    case "signedOut":
      return (
        <PageShell className="max-w-md">
          <AdminLogin
            notice={session.notice}
            onSignedIn={() => {
              setRunner(createBulkRunner((body) => postDecisionResult(body)))
              setSession({ status: "signedIn" })
            }}
          />
        </PageShell>
      )
    case "signedIn":
      return (
        <PageShell>
          <PageHeader
            title="Tinjauan"
            accent="laporan"
            description="Laporan Warga dan status pembaruan PIHPS."
            actions={
              <Button
                type="button"
                disabled={signingOut}
                onClick={() => {
                  setSigningOut(true)
                  setSignOutFailed(false)
                  void Effect.runPromise(
                    signOut().pipe(
                      Effect.match({
                        onFailure: () => {
                          setSigningOut(false)
                          setSignOutFailed(true)
                        },
                        onSuccess: () => {
                          setSigningOut(false)
                          setSession({ status: "signedOut", notice: "signedOut" })
                        },
                      }),
                    ),
                  )
                }}
              >
                {signingOut ? "Keluar…" : "Keluar"}
              </Button>
            }
          />
          {signOutFailed ? <StatusMessage tone="error" title="Gagal keluar. Coba lagi." /> : null}
          <PihpsAdminPanel onSessionExpired={expire} locked={bulkLock(bulk).locked} />
          <AdminDesk onSessionExpired={expire} runner={runner} />
        </PageShell>
      )
    case "expiredWithResult":
      return (
        <PageShell>
          <PageHeader
            title="Tinjauan"
            accent="laporan"
            description="Sesi berakhir. Hasil tindakan terakhir tetap ditampilkan sampai Anda masuk lagi."
          />
          <ExpiredBatchView runner={runner} onSignIn={signIn} />
        </PageShell>
      )
    default: {
      const _exhaustive: never = session
      return _exhaustive
    }
  }
}
