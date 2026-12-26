# Contributing

This guide covers how code in this repo is checked and how to keep it simple to read and change. Product terms are in [CONTEXT.md](CONTEXT.md), UI components and tokens in [DESIGN.md](DESIGN.md), and agent rules in [AGENTS.md](AGENTS.md). The reasons for the tooling choice and its measurements are in [docs/decisions/code-quality-tooling.md](docs/decisions/code-quality-tooling.md).

## Before you push

```sh
pnpm check:fix    # format and apply safe lint fixes (Biome)
pnpm check        # lint and format check, the same command CI runs
pnpm typecheck    # tsc --noEmit
pnpm test         # full test suite
pnpm build        # route generation and production build
```

`pnpm check` takes about 1 second. It fails on any lint error or warning and on any file that is not formatted. It also prints a short list of `info` items: known findings waiting for follow-up (see the decision record). Infos do not fail the check.

## Formatting

- Biome formats every handwritten `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts` and `.tsx` file Git tracks. New files are covered with no config change.
- Style: width 120, two-space indent, LF, double quotes, semicolons only where needed, trailing commas. You do not need to remember any of it; run `pnpm check:fix`.
- `pnpm check:fix` runs the formatter plus fixes that Biome marks as safe. Running it twice gives the same result. Review its diff like any other change.
- Do not run `biome ... --unsafe` across the repo. Unsafe fixes can change behavior. Example: Biome suggests `Math.max` for `earliest < SP2KP_METHOD_FROM ? SP2KP_METHOD_FROM : earliest` in `src/worker/sp2kp-sync.ts`, but those are ISO date strings and `Math.max` would return `NaN`.
- Editor: install the Biome extension (`biomejs.biome` in VS Code, or the Biome plugin for JetBrains or Zed) and turn on format on save. `.editorconfig` covers editors without it.
- Generated files (`**/*.gen.ts`, `src/routeTree.gen.ts`), `data/` and `public/` are excluded. Never format or edit them by hand; change their source and regenerate.

## Lint rules

Biome's recommended rules are on, with a short list of documented exceptions in `biome.json`. When a rule fires:

1. Fix the code. Most findings are real: missing hook dependencies, unused code, an assignment hidden inside a condition.
2. If the code is intentional and the rule cannot see why, add a one-line suppression right above it with the reason:

   ```ts
   // biome-ignore lint/suspicious/noControlCharactersInRegex: spreadsheet formula-injection guard must match leading control characters.
   ```

3. Do not switch a rule off for a whole file or the whole repo in a feature PR. Changing `biome.json` is a separate decision; update the decision record in the same PR.

Hook dependencies: list every value an effect reads. Listing an extra value as a deliberate re-run trigger (`rev`, `attempt`) is allowed. Leaving one out is not, because the effect would keep using an old value.

## Keep it simple (KISS)

- Write the direct version first. A loop, an early `return` or a plain `if` is fine. Reach for a helper, generic or option only when a second real caller needs it.
- Keep logic where it is used. One function that reads top to bottom beats three tiny ones that bounce the reader between files.
- Name things by what they mean in the domain (`latestPricedDate`, `nationalAvg`), not by their type (`data`, `obj`).
- Make impossible states impossible: tagged unions with an exhaustive `switch` and a `never` check, as in `src/components/ChartHighlights.tsx` and `src/components/LaporForm.tsx`.
- Validate at the edge with `Schema`, then trust the types inside. Do not re-check the same value in every layer.
- Follow the existing Effect style (`Effect.gen`, typed errors, `Clock` instead of `Date.now`; see AGENTS.md). Use `Effect.sync` when a block has nothing to `yield*`.
- Comments explain why, not what. `// rev is an intentional re-run trigger` helps; `// set the value` does not.

## Reuse or repeat (DRY)

DRY is about knowledge, not characters. The question is: if one copy changes, must the other change too?

**Keep a single source** when copies must stay in sync:

- Business rules and domain constants. `SP2KP_METHOD_FROM` in `src/data/sp2kp-catalog.ts` is the HNT method start date, read by the UI, the importer and the Worker refresh. `PHOTO_RETENTION_MS` in `src/lib/laporan.ts` sets the 30-day photo cutoff.
- Validation and data shapes: one `Schema` per external payload.
- UI patterns. Buttons, cards, selects, stats and empty states live in `packages/ui` and are imported from `@monitor-pangan/ui`. A UI pattern that shows up a second time moves there (AGENTS.md).
- When one rule has to live in two places (code and `r2-lifecycle.json` both encode the 30-day photo retention), add a test that pins both: `src/lib/laporan.test.ts` and `src/worker/laporan-store.test.ts` do this.

**Repetition is fine** when the copies only look alike:

- Test inputs. Dates such as `"2026-02-01"` written out in `scripts/sp2kp-hnt.test.mjs` are the spec. Pulling them into shared constants makes a failing test harder to read.
- Small helpers that behave differently. `find` in `src/components/LaporForm.test.tsx` walks `props.children`. The one in `src/components/price-table-selection-search.test.tsx` walks every prop. Merging them would need a flag and would make both tests harder to follow.
- Declarations that are repetitive on purpose, such as one `Data.TaggedError` class per error.
- Layout class strings at call sites (spacing, grid, width). Color, border, radius and type come from tokens.

**Do not abstract** when:

- there is one caller, or the second caller is hypothetical;
- the shared version needs a boolean or mode parameter to behave differently for each caller;
- the wrapper only renames something (`const fetchJson = (url) => fetch(url).then((r) => r.json())` used once);
- the copies belong to different domains that may diverge (PIHPS and SP2KP prices follow different source rules).

Rule of thumb: duplicated business rules are bugs waiting to happen, so remove them on the second copy. Duplicated mechanics are cheap, so wait until the third copy shows what is actually shared.

## Review checklist

- `pnpm check`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
- No generated file, dataset or snapshot changed unless the PR is about regenerating it.
- Any new `biome-ignore` has a specific reason; no new rule exceptions in `biome.json` without a decision record update.
- Business rules have one source, or a test that pins every copy.
- A reader new to the file can follow the change without opening five other files.
