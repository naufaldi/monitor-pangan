# Code quality tooling: Biome

Status: adopted in NAU-1287. Owner: repository maintainers. Revisit when the repo moves to TypeScript 7 or when a type-aware rule would have caught a real bug.

## Decision

Use [Biome](https://biomejs.dev) 2.6 as the single linter and formatter for handwritten JavaScript and TypeScript. `pnpm check` runs it locally and in CI (`.github/workflows/code-quality.yml`); `pnpm check:fix` applies formatting and safe fixes. `tsc --noEmit` stays the type gate. Rules, exceptions and the KISS/DRY guidance are in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## What the repo had before (a587ae1)

- No linter, no formatter, no `.editorconfig`. Style depended on each editor.
- CI (`pihps-history-validate.yml`) ran typecheck, history validation, tests and build. Nothing checked style or lint.
- 283 handwritten JS/TS files (29.2k lines) plus 14 generated `*.gen.ts` files.
- Style split by area: `src/` mostly double quotes and no semicolons, `scripts/` single quotes (260 single-quoted against 1,149 double-quoted imports), 11 files with semicolons, 3,520 lines over 100 columns and 1,551 over 120.

## Options compared on this repo

Measured on a 2 vCPU Capy cloud machine against the same tree. Lint counts use each tool's recommended set with generated files excluded.

| | Biome 2.6.12 | Oxlint 1.99 + Oxfmt 0.84 | ESLint 10.17 + typescript-eslint 8.77 + Prettier 3.10 |
|---|---|---|---|
| Packages installed | 1 (plus one platform binary) | 2 (plus platform binaries) | about 140 |
| Lint wall time | 0.37 s, 80 MB RSS | 0.06 s, 95 MB RSS | 7.6 s, 1.1 GB RSS without type info; 14.4 s, 1.24 GB with type info |
| Config files | 1 (`biome.json`) | 2 (`.oxlintrc.json`, `.oxfmtrc.json`) | 2 or more (`eslint.config.mjs`, Prettier config, plugin wiring) |
| One command for lint + format in CI | yes, `biome ci` | no, two commands | no, two tools |
| Formatter maturity | stable 2.x, about 97% Prettier output parity ([Biome comparison](https://biomejs.dev/formatter/differences-with-prettier/)) | Oxfmt is 0.x with breaking releases most weeks ([changelog](https://github.com/oxc-project/oxc/blob/main/npm/oxfmt/CHANGELOG.md)); passes Prettier JS/TS conformance ([Oxfmt docs](https://oxc.rs/docs/guide/usage/formatter)) | Prettier is the reference formatter |
| React hook dependency rule | yes (`useExhaustiveDependencies`, with an option to ignore extra deps) | yes (`react-hooks/exhaustive-deps`) | yes (official `eslint-plugin-react-hooks`) |
| Type-aware rules (floating promises and similar) | no | yes, through tsgolint, which tracks TypeScript 7 ([announcement](https://oxc.rs/blog/2026-07-22-type-aware-linting-stable)); this repo is on TypeScript 5.8 | yes, the most complete set; typescript-eslint supports TypeScript up to 6.0 ([dependency versions](https://typescript-eslint.io/users/dependency-versions/)) |
| Findings at default settings | 49 errors, 155 warnings, 66 infos | 16 warnings at default; 1,528 with React and correctness plugins on, 1,193 of them `react-in-jsx-scope`, which does not apply to the React 19 JSX transform | 89, 39 of them `no-undef` noise in `.mjs` scripts |

Formatter churn is about the same for all three because Biome and Oxfmt both follow Prettier's layout. The code is written as compact one-liners, so any of them reflows about half the lines once:

| Width, no semicolons, double quotes | Prettier | Oxfmt | Biome |
|---|---|---|---|
| 80 | +29,129 / -11,050 | +29,132 / -11,050 | +35,961 / -12,875 |
| 100 | +21,220 / -9,411 | +21,225 / -9,411 | +26,709 / -10,879 |
| 120 | +16,446 / -8,800 | +16,441 / -8,795 | +18,027 / -9,724 |

Single quotes would add about 3,000 more changed lines at every width, and semicolons about 8,000.

## Why Biome

- One dev dependency, one config file and one CI command cover formatting and linting. Contributors learn one tool.
- It is stable (2.x) and fast enough to run on every save and in pre-push without anyone noticing.
- Its recommended rules found real issues here (missing hook dependencies, unused code, an assignment hidden inside an expression) while staying small enough to triage file by file.
- Oxlint is faster, but it would pair with a 0.x formatter that still ships breaking releases most weeks, and its type-aware mode assumes TypeScript 7.
- ESLint with typescript-eslint has the deepest rule set, including type-aware rules. On this repo it costs 20 to 40 times the time, about 1.2 GB of memory on a 2 vCPU machine and about 140 packages, and it still needs Prettier as a second tool.

## Drawbacks we accept

- **No type-aware lint.** `tsc` checks types. It does not report floating promises, misused promises or non-exhaustive switches over unions. A one-off typescript-eslint run with those rules found 0 floating or misused promises (the code uses `void Effect.runPromise(...)`), 1 non-exhaustive switch (`src/components/PriceFreshness.tsx:10`, which has a default branch) and 84 `no-unnecessary-condition` reports, mostly defensive checks. The gap is real but cheap today. Revisit with Oxlint plus tsgolint after a TypeScript 7 upgrade, or with a small typescript-eslint job, if one of these patterns causes a bug.
- **Prettier parity is about 97%.** Biome formats a few member chains differently from Prettier. Its first pass on this repo was not idempotent for two files (`src/worker/ingest.ts`, `src/worker/price-store.ts`); the second pass settled them and later passes make no changes.
- **The hook rule cannot read intent.** Many effects here list a cache-busting `rev` or `attempt` value on purpose. We switch off reports of extra dependencies only; missing dependencies still fail.
- **One reformat touches 237 files.** It lands as its own commit (`style: apply Biome formatting...`) and contains no other changes.

## Formatting settings

Width 120, two-space indent, LF, double quotes, semicolons only where needed, trailing commas everywhere. Each choice follows the majority of existing code and gives the smallest diff (table above). Import sorting (Biome assist) is off to keep the first diff small; it can be switched on later in its own PR.

## Coverage

`biome.json` includes every `js, mjs, cjs, jsx, ts, mts, cts, tsx` file that Git tracks, so new handwritten files are checked without any config change. Excluded: `**/*.gen.ts` (route tree and datasets), `data/` and `public/`. JSON, CSS, Markdown and SQL are out of scope. At the adoption commit, Biome checks 283 of 297 tracked JS/TS files; the 14 left out are all `*.gen.ts`.

## Exceptions at adoption

| Where | Rule | Why | Type |
|---|---|---|---|
| global | `style/noNonNullAssertion` off | 135 hits, mostly `array[i]!` inside bounded loops; style preference, not a defect class | rule off |
| global | `style/useTemplate` off | 58 hits; string concatenation is a readable choice, and the fix is unsafe for objects with custom `valueOf` | rule off |
| global | `useExhaustiveDependencies.reportUnnecessaryDependencies: false` | 24 hits, all intentional re-run triggers (`rev`, `attempt`, `pathname`) | option; missing deps still fail |
| `src/lib/price-csv.ts` | `noControlCharactersInRegex` | CSV formula-injection guard must match control characters | one line |
| `src/worker/sp2kp-sync.ts` | `useMathMinMax` | operands are ISO date strings; `Math.max` would return `NaN` | one line |
| `packages/ui/src/listbox.tsx` | `useIndexOf` | `event.target` is an `EventTarget`; `indexOf` does not type-check | one line |
| two test helpers | `noExplicitAny` | helper reads arbitrary props from rendered React elements | one line each |

## Open findings for follow-up

These rules stay on everywhere. In the files below only, these rules report at `info` level: Biome prints them on every `pnpm check` run, but they do not fail it. Each fix needs UI or behavior judgment outside a tooling change. New files and all other files fail on these rules.

| Rule | Count | Locations | Notes |
|---|---|---|---|
| `useExhaustiveDependencies` (missing deps) | 3 | `src/components/AdminDesk.tsx:211` (`reload`, `controller.invalidate`), `src/components/PihpsAdminPanel.tsx:43` (`load`) | Effects meant to run on mount only. If a parent passes a new `onReject` or `onSessionExpired`, the first load still calls the old one. Likely fix: React 19.2 `useEffectEvent`. |
| `noArrayIndexKey` | 4 | `src/components/TrendChart.tsx:339, 348, 357, 368` | SVG area segments keyed by index; check whether segment order can change |
| `noSvgWithoutTitle` | 2 | `packages/ui/src/field.tsx:83`, `src/components/TrendChart.tsx:265` | decorative icon versus chart; needs a title or `aria-hidden` decision |
| `noNoninteractiveTabindex` | 2 | `src/components/DayaBeliTable.tsx:130`, `src/components/TrendChart.tsx:271` | likely intentional: a focusable scroll region and a keyboard-navigable chart; confirm and give each a role |
| `noAriaHiddenOnFocusable` | 1 | `src/components/TrendChart.tsx:413` | `aria-hidden` group inside a focusable SVG |
| `useAriaPropsSupportedByRole` | 1 | `src/components/DayaBeliTable.tsx:127` | `aria-label` on an element without a role |
| `useSemanticElements` | 3 | `packages/ui/src/listbox.tsx:180`, `packages/ui/src/segmented.tsx:26`, `src/components/DatePicker.tsx:66` | `role="group"` versus `<fieldset>` |
| `noStaticElementInteractions`, `noNoninteractiveElementToInteractiveRole` | 2 | `packages/ui/src/listbox.tsx:60, 120` | listbox keyboard pattern; check against the ARIA listbox pattern |

Downside: a new hook bug inside `AdminDesk.tsx` or `PihpsAdminPanel.tsx` would also report at `info` until those files are fixed. Remove each override once its follow-up lands.

## Sources (read 26 Dec 2026)

- Biome 2.6.12 release: https://github.com/biomejs/biome/releases/tag/%40biomejs%2Fbiome%402.6.12
- Biome comparison with Prettier, ESLint and Oxc: https://biomejs.dev/formatter/differences-with-prettier/
- Biome in CI: https://biomejs.dev/recipes/continuous-integration/
- Biome `useExhaustiveDependencies`: https://biomejs.dev/linter/rules/use-exhaustive-dependencies/
- Oxfmt: https://oxc.rs/docs/guide/usage/formatter and changelog https://github.com/oxc-project/oxc/blob/main/npm/oxfmt/CHANGELOG.md
- Oxlint type-aware linting: https://oxc.rs/blog/2026-07-22-type-aware-linting-stable
- typescript-eslint: https://typescript-eslint.io/packages/typescript-eslint/ and https://typescript-eslint.io/users/dependency-versions/
- Prettier 3.10.3: https://github.com/prettier/prettier/releases/tag/3.10.3
