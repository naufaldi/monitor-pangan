import { useState } from "react"
import { Effect } from "effect"
import { Button, Card, FieldInput, PageHeader, StatusMessage } from "@monitor-pangan/ui"
import { LaporanClientError, signIn } from "#/data/laporan-client.ts"
import { signedOutNoticeCopy, signInFailureCopy, type SignedOutNotice } from "./admin-copy.ts"

type AdminLoginProps = {
  notice: SignedOutNotice
  onSignedIn: () => void
}

/** Owner sign-in. Credentials go straight to the Worker; the page keeps nothing after submit. */
export function AdminLogin({ notice, onSignedIn }: AdminLoginProps) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <PageHeader
        title="Masuk"
        accent="admin"
        description="Khusus pengelola Monitor Pangan untuk meninjau Laporan Warga dan memantau pembaruan PIHPS. Tidak ada pendaftaran publik."
      />
      <Card padding="lg" className="flex flex-col gap-4">
        {notice != null && error == null ? (
          <p role="status" className="text-sm text-ink">
            {signedOutNoticeCopy(notice)}
          </p>
        ) : null}
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (submitting) return
            setSubmitting(true)
            setError(null)
            void Effect.runPromise(
              signIn(email, password).pipe(
                Effect.match({
                  onFailure: (failure) => {
                    setSubmitting(false)
                    setPassword("")
                    setError(signInFailureCopy(failure instanceof LaporanClientError ? failure.status : 0))
                  },
                  onSuccess: () => {
                    setSubmitting(false)
                    setPassword("")
                    onSignedIn()
                  },
                }),
              ),
            )
          }}
        >
          <FieldInput
            label="Email"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <FieldInput
            label="Kata sandi"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error != null ? <StatusMessage tone="error" title={error} bare className="px-0 py-0" /> : null}
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? "Memeriksa…" : "Masuk"}
          </Button>
        </form>
      </Card>
    </>
  )
}
