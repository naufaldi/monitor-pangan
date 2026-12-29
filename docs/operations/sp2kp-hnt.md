# SP2KP HNT operations (national terigu, kedelai impor, ikan kembung, tahu and tempe)

Current code: [`scripts/sp2kp-cli.mjs`](../../scripts/sp2kp-cli.mjs),
[`scripts/sp2kp-hnt.mjs`](../../scripts/sp2kp-hnt.mjs),
[`src/data/sp2kp-hnt.ts`](../../src/data/sp2kp-hnt.ts),
[`src/worker/sp2kp-sync.ts`](../../src/worker/sp2kp-sync.ts),
[`src/worker/sp2kp-sync-store.ts`](../../src/worker/sp2kp-sync-store.ts),
[`src/worker/sp2kp-store.ts`](../../src/worker/sp2kp-store.ts),
[`src/worker/sp2kp-http.ts`](../../src/worker/sp2kp-http.ts),
[`src/data/sp2kp-catalog.ts`](../../src/data/sp2kp-catalog.ts).
Use Node 24 and pnpm from the repository root.

## What this is

A national daily price for five Kemendag SP2KP variants, shown in its own panel on
Peta: Tepung Terigu (variant 26, kode 119001), Kedelai Impor (variant 48, kode
120001), Ikan Kembung (variant 30, kode 123001), Tahu Putih (variant 35, kode
120003) and Tempe Bungkus (variant 36, kode 120004). HNT (Harga Nasional Tertimbang) is a weighted national figure in Rp/kg.
It is not the PIHPS provincial map, not the app's derived national average and
not a market-level or per-region price.

The Worker has an opt-in scheduled refresh for these five variants. It is
**disabled by default**, even when this code is merged or deployed: the checked-in
`SP2KP_REFRESH_ENABLED` var is `"false"`, and only the exact value `"true"`
enables a fetch. The operator CLI below remains the explicit manual path and
writes to a local database only.

## Storage ownership

| Store | Owner and evidence |
| --- | --- |
| D1 `sp2kp_national_prices` | One current value per date, commodity and source. Positive integer Rp/kg, refused by the table itself since schema version 3, `fetched_at` of the evidence behind that value, `revision` starting at 1. No region column and no reference to a PIHPS-owned table. |
| D1 `sp2kp_national_revisions` | Append-only log: one row per revision with the price and the evidence time. A correction never erases the earlier value. |
| D1 `job_runs` | Scheduled SP2KP runs add rows with `source_id='sp2kp-hnt'`, `status='complete'` or `'error'`, `rows_upserted` equal to the price rows actually inserted or changed, and a sanitized `note`. PIHPS health reads filter `source_id='pihps'`. |
| `data/raw/sp2kp/` | Ignored local source responses, exactly as received, one file per variant and range. A refused response is kept as evidence. |
| `data/repairs/` | Ignored planned SQL and reports for a local apply. |

Commodity ids are validated against `SP2KP_COMMODITIES` when a row is planned and
when it is read. A row for another source id, or an unknown commodity, is never
returned. CLI plan SQL does not write the PIHPS tables, `source_days`, `job_runs`
or `pihps_fresh_state`; the scheduled job writes only the two SP2KP tables and
its own `job_runs` source id. Neither path writes a PIHPS job or coverage row.

From schema version 3 both tables refuse anything but a positive integer price, on
insert and on update: a `CHECK` in the table definition, and triggers that carry
the same rule onto a database created before that version. A row written earlier
with another value is left in place and keeps failing the read closed; delete that
row and import the day again.

## Scheduled refresh (opt-in, disabled by default)

The checked-in Worker trigger is `0 12 * * MON-FRI` in UTC: Monday–Friday
**12:00 UTC = 19:00 Asia/Jakarta (WIB)**. When `SP2KP_REFRESH_ENABLED` is exactly
`"true"`, the same invocation runs this SP2KP job first, then PIHPS ingest.
Each upstream request is aborted after 60 seconds so a stall cannot consume the
15-minute cron wall clock.

- **Default off.** `SP2KP_REFRESH_ENABLED = "false"` in `[vars]` of
  `wrangler.toml`. Absent, `"false"`, `"TRUE"` or any value other than `"true"`
  skips the SP2KP fetch: zero SP2KP HTTP requests, zero SP2KP D1 writes, no
  SP2KP job row. PIHPS ingest still runs. It logs `sp2kp_refresh_disabled`.
- **Cadence and bounded window.** One weekday run fetches the inclusive Jakarta
  day window `max(2026-02-01, today - 6 days) .. today` (7 calendar days): five
  sequential keyless requests, one per catalog variant, 500 ms apart, no retry
  and no historical backfill. It catches recent late publication, missing weekdays
  inside the window and revised readings; days older than the window need the
  existing manual fetch/plan path. Weekends and holidays stay absent; no value is
  ever zero-filled. At most one request per variant runs per weekday trigger.
- **Validation and atomic writes.** The job reuses the same range/response rules
  as the CLI (`src/data/sp2kp-hnt.ts`): explicit range inside the HNT method
  period, `status === "success"`, `data` array of valid calendar dates and
  positive integer Rp/kg, dates inside the requested range and not after the
  fetch date, conflicting duplicate days refused. Survey dates, units (kg),
  variant, `source_id='sp2kp-hnt'` and `raw_ref` are preserved. All five variants
  are fetched and validated before any write; any failure records an error job and
  writes no SP2KP rows. The D1 batch applies only the two SP2KP tables with the
  same write-time guards as the planner: same price changes nothing; a different
  price with a later or equal `fetched_at` replaces the value, bumps `revision`
  and appends to `sp2kp_national_revisions`; older evidence cannot overwrite a
  newer stored row or add a revision. `rows_upserted` comes from D1
  `meta.changes`, not a precomputed report, so concurrent or repeated runs cannot
  double-log a revision.
- **Provenance and job evidence.** `raw_ref` is
  `sp2kp-hnt:<variantId>:<from>..<to>:<fetchedAt>`; raw response bodies are not
  stored in D1 or Worker storage (full raw evidence remains the local CLI path).
  `started_at` is the trigger's `scheduledTime` in UTC ISO when present (falling
  back to the Worker clock). A successful job note is
  `range=<from>..<to> observations=<n> changed=<n> revisions=<n> category=complete`;
  an error job keeps the same fields with the sanitized category
  (`Sp2kpError`, `StoreError` or `Defect`) and no raw exception or URL.

### Activation (only after separate authorization)

Do not enable while the terms/automated-access question is open. Activation
requires all of:

1. Written confirmation from Kemendag that scheduled automated access to the
   public SP2KP API is permitted (see the source limits and MONI-31 below).
2. Separate deployment authorization.
3. A check of the target D1 SP2KP rows: the schedule only refreshes the rolling
   7-day window; existing/older production history still comes from the manual
   path and is not backfilled by this job.
4. Set `SP2KP_REFRESH_ENABLED = "true"` (Cloudflare dashboard variable or
   `wrangler.toml`) and deploy through the authorized release path.
5. Verify the deployed trigger in Cloudflare Cron Trigger Events and inspect the
   first `job_runs` row and `sp2kp_national_prices` / `sp2kp_national_revisions`
   changes. Real trigger evidence is separate from local tests.

### Disabling and observing failures

- **Disable:** set `SP2KP_REFRESH_ENABLED = "false"` (or remove the var) and
  deploy. The next firing still runs PIHPS, skips SP2KP, and logs
  `sp2kp_refresh_disabled`; an in-flight run may finish. Removing
  `0 12 * * MON-FRI` from `wrangler.toml` removes the only weekday trigger, so
  PIHPS ingest also stops. Disable SP2KP only with the flag. Disabling does not
  delete stored observations or revisions.
- **Observe:** a PIHPS or SP2KP failure still lets the other job finish, then
  rejects the handler, so Cloudflare Cron Trigger Events marks the invocation
  failed. The SP2KP job is recorded with `source_id='sp2kp-hnt'`,
  `status='error'`, `rows_upserted=0` (unless a prior run committed) and a
  sanitized `note`. Structured logs use `sp2kp_refresh` (`outcome`, `category`,
  `range`, counts), `sp2kp_job_record_failed` if the job row itself cannot be
  written, and `sp2kp_refresh_disabled` for the default-off path. Read-only
  inspection of the latest SP2KP jobs:

```sh
pnpm exec wrangler d1 execute monitor-pangan --local \
  --command "SELECT started_at, status, rows_upserted, note FROM job_runs WHERE source_id = 'sp2kp-hnt' ORDER BY id DESC LIMIT 20" --json
```

Use `--remote` only with authorized read access and record the observation time
and target. Missing account access means remote state is unverified, not empty.

## Commands

Fetch one bounded range for every variant (five keyless requests, 500 ms apart, no
retry):

```sh
pnpm sp2kp:fetch --from 2026-12-01 --to 2026-12-15
```

Plan against an explicit read-only local baseline. Nothing is applied:

```sh
pnpm sp2kp:plan --raw data/raw/sp2kp/hnt-26-2026-12-01_2026-12-15.json \
  --raw data/raw/sp2kp/hnt-48-2026-12-01_2026-12-15.json \
  --raw data/raw/sp2kp/hnt-30-2026-12-01_2026-12-15.json \
  --raw data/raw/sp2kp/hnt-35-2026-12-01_2026-12-15.json \
  --raw data/raw/sp2kp/hnt-36-2026-12-01_2026-12-15.json \
  --existing-db /absolute/path/to/local-d1.sqlite \
  --out data/repairs/sp2kp-2026-12-01_2026-12-15.local.sql
```

The output path and the report path may not be the baseline or a raw file, or an
alias of either (a symlink or a hard link). Paths are compared the way the file
system resolves them when a file is opened, one component at a time, so a symbolic
link to a directory followed by `..` is the directory it lands in, and a link to a
file that does not exist yet is that file. The command checks this before it reads
or writes anything, so a mistyped path cannot cost the baseline or the evidence.

The baseline must be a plain file path: SQLite opens a `file:` location as a URI,
which is not a name this check can compare, and the command refuses one. The
planner only creates files. It never writes through a symbolic link and never
overwrites an existing file, so remove an earlier plan or choose another path to
plan again.

The report next to the SQL (`<out>.report.json`) states inserts, updates,
unchanged and stale rows against that baseline. Review it, then apply to the
local database only:

```sh
pnpm exec wrangler d1 execute monitor-pangan --local --file data/repairs/sp2kp-2026-12-01_2026-12-15.local.sql --json
```

Read back through the Worker:

```sh
curl -s http://127.0.0.1:8787/api/sp2kp/national
```

Find the local database file with
`rg --files --hidden --no-ignore .wrangler/state/v3/d1 -g '*.sqlite'`. Never add
`--remote` to these commands.

## What is refused

The planner writes no SQL and no report, and touches no database, when any of
these holds. A fetch that receives a JSON response still stores it, exactly as
received, as evidence of what the source returned, even when that response is then
refused; a request that fails stores nothing for that variant. The scheduled job
applies the same response/range rules to live responses and writes nothing and
records an error job on any refusal.

- the range is not an explicit valid inclusive pair, starts after it ends, ends
  after today in Asia/Jakarta, is longer than 366 days, or starts before
  2026-02-01;
- the response is not JSON, `status` is not `success`, or `data` is not an array
  of `{tanggal_data, harga}`;
- a price is not a positive integer, or a date is not a real calendar date;
- a date is outside the requested range or after the fetch date;
- one day carries two different prices, in one file or across the files of one plan;
- the output path or the report path is the baseline or a raw file, or an alias of
  either, or the output and the report are the same file;
- the baseline is named as a SQLite URI, or the output or report path is a symbolic
  link or already exists.

The range rules are applied again to every stored file when a plan is made, against
the clock at that moment, so a file edited by hand cannot carry a range a fetch would
have refused, and `fetchedAt` may not lie after that clock. A valid range with no
observations at all is not malformed: it plans zero statements.

A day the source does not publish (weekend, holiday) has no row. It is never zero.

## Revisions

SP2KP computes values server-side and a published date can change. An observation
with a later or equal `fetched_at` and a different price replaces the stored
value, bumps `revision` and adds a row to `sp2kp_national_revisions`. An
observation with the same price changes nothing, so a repeat import of the same
file reports zero inserts and zero updates and the same SQL applied twice makes
no change. Evidence older than the stored value is reported stale and cannot
apply. Where two files overlap on one day with the same price, the newer file
supplies the evidence; two different prices for one day are refused. The
scheduled job uses the same SQL guards in one D1 batch, so stale or concurrent
older evidence cannot revert a newer value or duplicate a revision.

## Source limits

- **Endpoint.** `GET https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series`
  with `tanggal_start`, `tanggal_end` and `variant_id`. It is public and keyless,
  but undocumented and unversioned: the path was read from the public dashboard's
  own requests and can move with a deploy. No `Referer`, cookie or token is sent.
- **Rate limit.** The gateway reports `X-Ratelimit-Limit: 100` per minute. One
  fetch run (CLI or scheduled weekday run) makes five requests.
- **Method date.** The dashboard footnotes the HNT method "Per Februari 2026" and
  the About page says the earlier national figure used a different mean. Values
  before 2026-02-01 are not stored as HNT.
- **Level.** SP2KP describes monitoring "di pasar tradisional dan titik pantau
  lainnya". The UI does not call HNT "eceran", because the source does not state
  a retail level for it.
- **Scope.** Only the national HNT figure for variants 26, 48, 30, 35 and 36 is
  stored. Ikan Tongkol (20), Ikan Bandeng (24) and Ikan Teri (23) have no HNT: the
  endpoint answers `data: null` for them, so they are not in the catalog. Garam
  Halus (41) has an HNT series but is not offered on Peta.
  Province, kab/kota and market data use other endpoints and other statistics and
  are not imported.
- **Terms.** The Satu Data Kemendag terms
  (https://satudata.kemendag.go.id/syarat-ketentuan, read 16 December 2026) name
  "Harga pada SP2KP" among the portal's data, declare that data *Data Terbuka*, and
  allow reuse and commercial use with attribution in the form "Sumber: Portal Satu
  Data Kementerian Perdagangan (satudata.kemendag.go.id) – [Tahun], diolah kembali
  oleh …". Those terms govern the portal; the values here come from SP2KP's own
  public API, which the portal FAQ says it is directly connected to. No separate
  terms were found on the SP2KP pages inspected. Automated scheduled API access
  remains unresolved by those terms (MONI-31: §5.3 and §8.1), which is why the job
  stays disabled until written confirmation and separate authorization. The Peta
  panel carries that attribution for every variant it shows, dated by the newest
  survey year shown (or the current year while no observation is shown), ending
  "diolah kembali oleh Monitor Pangan".
- **Not verified.** Whether a published past date has ever been revised; whether
  the endpoint keeps working without `Referer` beyond the passes made on 15
  December 2026; any provenance field equivalent to `raw_ref`; live deployment or
  real Cron Trigger execution.

## Not done

No production activation, no deployment, no remote database write and no live
scheduled fetch. The scheduled job is present but default-off; the panel reads
whatever a local import or an authorized future scheduled run stored.
