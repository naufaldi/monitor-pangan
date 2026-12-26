# AGENTS.md — Monitor Pangan

This is the Monitor Pangan repo. Base branch is `main`. Use `pnpm` from the repo root.

## Agent workflow (every task)

- Load the `faldi-mode` skill before starting any task, however small, and follow it through investigation, implementation, verification, review, and delivery. Take its shortest path for trivial changes instead of skipping it. Load `faldi-verify` before verifying. Reload `faldi-mode` after context compaction or when a new task starts in the same thread, and tell any subagent or new thread to load it first.
- For UI work (components, styling, layout, interaction, animation, user-visible flows), load the Emil skills, starting with `emil-ask-emil` to pick which ones apply and in what order.
- For component creation, use the official shadcn skill (`shadcn`). If it is not installed, read the upstream skill at https://github.com/shadcn-ui/ui/blob/main/skills/shadcn/SKILL.md (docs: https://ui.shadcn.com/docs/skills) as reference instead. Do not install it, add dependencies, or copy its code without an explicit request. This repo has no `components.json`, so the skill's `shadcn` CLI steps do not apply.
- shadcn and Emil guidance never overrides the rules below: new components live in `packages/ui`, are exported from `index.ts`, extend existing primitives instead of duplicating them, and are styled only with tokens from `packages/ui/src/tokens.css`.

## Stack

TanStack Start + TanStack Router + React 19 + Vite 8 + Tailwind 4 + Leaflet, Cloudflare D1 (`db/schema.sql`) via Wrangler. TypeScript 5.8, ESM (`type: module`), `strict: true`.

## Monorepo layout

- `packages/ui/` is the single shared frontend package (`@monitor-pangan/ui`).
- The app lives at the repo root (`src/`). Root `package.json` declares `workspaces: ["packages/*"]` and depends on `@monitor-pangan/ui` via `workspace:*`.
- `tsconfig.json` maps `@monitor-pangan/ui` to `./packages/ui/src/index.ts` and `#/*` to `./src/*`.
- Do not create a second button, card, badge, input, or select implementation in the app.

## Reusable components (always)

Always build UI from reusable components in `@monitor-pangan/ui`. Consistency comes from one implementation per pattern.

- Before writing markup, check `packages/ui/src/index.ts` for a component or class helper that already does the job, and use it.
- If one exists but doesn't fit, extend it with a prop or variant in `packages/ui`. Do not fork it or restyle it in the call site.
- If a pattern has no shared component yet and shows up a second time (select, search box, option row, stat, delta, card header, table cell, page shell, toolbar, empty/error state), move it into `packages/ui`, export it from `index.ts`, and replace both copies in the same change.
- Components in `packages/ui` take data through props and never import from `src/`. App-specific logic stays in `src/components`, composed from the shared pieces.
- Style shared components only with tokens. Callers pass `className` for layout (spacing, width, grid), not for color, border, radius or typography.

## Layout

- `src/routes/` — file routes (`__root.tsx` owns header and `Navbar`, `index.tsx` owns map plus table, `tren.tsx` owns trends plus movers)
- `src/components/` — presentational components driven by props from `src/data/provider.ts`
- `src/data/provider.ts` — `PriceDataProvider` contract UI renders against
- `src/data/*.gen.ts`, `src/routeTree.gen.ts` — generated, do not edit
- `scripts/*.mjs` — PIHPS / Panel Harga scrape, normalize, seed
- `db/schema.sql`, `data/snapshots/latest.json`, `DATA_SOURCES.md`
- Domain glossary: `CONTEXT.md`. Never present `Data contoh` as official data.

## Frontend UI system

Single source of truth is `packages/ui/`.

- `packages/ui/src/tokens.css` owns all design tokens. `src/styles.css` imports it and adds only base layers and Leaflet overrides.
- `packages/ui/src/primitives.tsx` owns `Button`, `Card`, `Badge`, `Input`, `Select` plus the `buttonClass`, `cardClass`, `badgeClass`, `inputClass`, `selectClass` helpers and `cn`.
- `packages/ui/src/index.ts` is the only public entrypoint. Import from `@monitor-pangan/ui`, never by relative path into `packages/`.
- Use tokens (`bg-paper`, `bg-canvas`, `text-ink`, `text-slate`, `border-hairline`) for chrome. Do not hardcode hex for chrome.
- Commodity picking uses the grouped `CommoditySelect` combobox, not a tab strip.
- `src/routes/tren.tsx` keeps the exhaustive `switch` with a `never` default for direction labels.

## Commands

```sh
pnpm install
pnpm check         # Biome lint + format check, same as CI
pnpm check:fix     # format and apply safe lint fixes
pnpm typecheck     # tsc --noEmit
pnpm build         # route generation plus production build
pnpm test          # vitest run: every test file, the premerge gate
pnpm test:fast     # every test outside scripts/, on every CPU
pnpm test:scripts  # only scripts/*.test.mjs (PIHPS, SP2KP and local-stack scripts), on every CPU
pnpm dev --port 3001
```

To run the local D1, Worker and Vite stack together on Linux, use `node scripts/local-stack.mjs start|status|stop`. On Windows, start them manually as described in `README.md`.

On a Capy cloud machine, sleep stops running processes and clears `/tmp`. The checkout, its ignored `.wrangler/state` and `dist/`, and `~/.capy/work` survive.

- Keep reusable, nonsensitive scratch inputs such as `screens.json`, notes and logs under `~/.capy/work`, never under `/tmp`. Never put secrets there.
- After a wake, run `node scripts/local-stack.mjs status` (about 0.4 s). If it fails, run `start`: it reuses the local D1 and `dist/client` (about 4 s, against about 7.5 s with `--build`).
- Do not rerun `pnpm install` or pass `--build` after a wake unless the lockfile changed, or the Worker on port 8787 must serve newer UI code. Vite on port 3001 serves the source directly.
- To watch for a long command, wait on its operation instead of looping `status` or `sleep`.

## Environment variables

The repo is public: no SOPS file, no `.dev.vars` or values in git. Worker secrets are set with `wrangler secret put`; local values live in the gitignored `.dev.vars`. Details in `docs/operations/admin.md` and `DATA_SOURCES.md`.

- `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` (from `pnpm --silent admin:credential`), `ADMIN_SESSION_SECRET` (32+ characters): owner sign-in for `/admin`. `ADMIN_LOGIN_LIMITER` is a rate-limit binding in `wrangler.toml`.
- `TURNSTILE_SECRET`, `TURNSTILE_SITE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: citizen report submission and photo upload. `R2_BUCKET_NAME` is a plain var.
- `SP2KP_REFRESH_ENABLED`: plain var in `wrangler.toml`, default `"false"`; only `"true"` enables the scheduled SP2KP HNT refresh. Activation, disabling and failure observation are in `docs/operations/sp2kp-hnt.md`.

## Effect Conventions

Effect is a runtime dependency. Before changing Effect code, read the effect-ts skill + nearby source.

- Skill: `.agents/skills/effect-ts/SKILL.md`; API source: `node_modules/effect/src`.

- Prefer `Effect.gen` and `Effect.fn` for programs, `Context.Tag` class-extends idiom with `Layer` for services.
- Use `Schema` for all external validation, typed errors over thrown exceptions.
- Do not use `async` / `await`, `try` / `catch`, `Date.now` or `new Date` (use `Clock`), or `Effect.runSync` in tests.
- Wrap existing async APIs with `Effect.tryPromise`, exit with `Effect.runPromise`.
- Tests use `@effect/vitest` (`it.effect`, `it.live` already provide a `Scope`) with `assert`, never Vitest `expect`. Do not wrap test bodies in `Effect.scoped`.
- Keep changes focused, follow patterns in `src/data/provider.ts`.

## Proof, scaled to risk

- High risk (payments, auth, permissions, migrations, data writes, concurrency): a regression test that fails before and passes after, plus an integration test on the real flow.
- Normal (app feature or bug fix): add one test of user-visible behavior or extend an existing one.
- Low risk (copy, styling, docs, config, or refactors covered by existing tests): no new tests. Run affected existing checks; docs-only edits need no app tests while working.
- Every UI change: capture and inspect before and after screenshots of the same screen and steps. Link both in the PR.
- For those screenshots, use `node scripts/capture-ui.mjs --task <dir> --phase before|after` against the running local app instead of a hand-written capture script. It captures matched 390 and 1280 px views from a faldi-verify `screens.json` with the installed Chrome. Setup, steps and exit codes are in `docs/operations/ui-capture.md`.
- Run `pnpm check`, `pnpm typecheck` and `pnpm build` for code changes. Lint, formatting, KISS/DRY guidance and allowed exceptions are in `CONTRIBUTING.md`; never edit `biome.json` rule exceptions without updating `docs/decisions/code-quality-tooling.md`. Run affected tests with `pnpm test <file>` while working. For broader mid-work feedback, run `pnpm test:fast`, plus `pnpm test:scripts` when you touch `scripts/`, `data/history/` or code those scripts import. The two lanes split test files by path, so together they run every file, but neither one alone is the gate. On a 2-vCPU machine Vitest defaults to one worker; `pnpm test --maxWorkers=100%` runs the same full suite on every CPU. Before merging, rebase onto the latest `main` and run `pnpm test` locally on that exact commit. If `main` moves again, rerun the full suite only when the new commits touch the same packages or areas; otherwise rerun the affected tests. Do not rely on CI for this gate.
- `vitest.config.ts` runs the files in `sharedCandidates` with `isolate: false` (one module graph per worker), and every other file, including all of `scripts/`, isolated. New test files start isolated. Add one to `sharedCandidates` only when it leaves no global or module state behind and passes `pnpm test --maxWorkers=100% --sequence.shuffle.files` with a few seeds. A listed file that uses `vi.mock`, `vi.hoisted`, `vi.stubGlobal`, `vi.spyOn`, fake timers, `globalThis.x =` or `process.env` writes falls back to isolated automatically.
- Rerun an unrelated flaky test once. If it still fails, skip it with an issue link and continue. Fix it only if it blocks all merges.
- Do not start test-only, audit, or tooling work unless requested or it blocks a release. Note the gap in the PR. Report what you checked, the result, and any check you could not run.

## Generated Files

Do not edit `src/routeTree.gen.ts` or `src/data/*.gen.ts`. Update their sources and regenerate.
