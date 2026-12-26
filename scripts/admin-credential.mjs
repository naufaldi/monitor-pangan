// Prints an ADMIN_PASSWORD_HASH for the Worker. The password is read without echo and never written anywhere.
// Usage: pnpm --silent admin:credential | pnpm exec wrangler secret put ADMIN_PASSWORD_HASH
// --stdin reads one line from standard input instead (for disposable local test credentials only).
import { createInterface } from "node:readline"
import { Effect } from "effect"
import { hashPassword } from "../src/worker/admin-password.ts"

const MIN_LENGTH = 12

const fail = (message) => {
  process.stderr.write(`admin-credential: ${message}\n`)
  process.exit(1)
}

const finish = (password) => {
  if (password.length < MIN_LENGTH) fail(`password must be at least ${MIN_LENGTH} characters`)
  Effect.runPromise(hashPassword(password)).then(
    (hash) => process.stdout.write(`${hash}\n`),
    () => fail("could not derive the hash"),
  )
}

if (process.argv.includes("--stdin")) {
  let input = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (chunk) => {
    input += chunk
  })
  process.stdin.on("end", () => finish(input.replace(/\r?\n$/, "")))
} else {
  if (!process.stdin.isTTY) fail("run in an interactive terminal, or pass --stdin")
  const ask = (prompt, next) => {
    process.stderr.write(prompt)
    const rl = createInterface({ input: process.stdin, terminal: true })
    rl._writeToOutput = () => {}
    rl.question("", (answer) => {
      rl.close()
      process.stderr.write("\n")
      next(answer)
    })
  }
  ask("Kata sandi admin: ", (first) =>
    ask("Ulangi kata sandi: ", (second) => {
      if (first !== second) fail("passwords do not match")
      finish(first)
    }),
  )
}
