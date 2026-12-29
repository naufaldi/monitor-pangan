# DATA_SOURCES.md — Monitor Pangan provenance

Unofficial dashboard of published food-price observations. PIHPS prices and
sample data have separate provenance; sample data must never be labeled official.
Source sites:

- Panel Harga Pangan, Badan Pangan Nasional — https://panelharga.badanpangan.go.id/
- NFA Web API docs / registration — https://webapi.badanpangan.go.id/documentasi
- Open Data Pangan — https://data.badanpangan.go.id/
- PIHPS Bank Indonesia FAQ — https://www.bi.go.id/hargapangan/Informasi/FAQ
- SP2KP Kemendag, national HNT series — https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series
- Satu Data Kemendag terms (covers "Harga pada SP2KP") — https://satudata.kemendag.go.id/syarat-ketentuan

The current custom Worker serves official PIHPS observations from D1 and runs
daily ingestion. [The operations runbook](docs/operations/pihps.md) owns health,
schedule, audit, clean-checkout recovery and target-specific repair commands.
The 19 October 2026 production audit and local restoration below are separate
dated results; local success does not establish production backfill/deployment.

## What the scrapers do (2026-09-16)

`pnpm run ingest` runs two public, keyless scrapers — the same calls the public
sites make — rate-limited one-shot, cached to `data/raw/`:

**PIHPS BI (live daily prices, primary)** — `scripts/scrape-pihps.mjs [YYYY-MM-DD]`
- `GET /hargapangan/WebSite/TabelHarga/GetGridDataDaerah` with
  `price_type_id=1` (pasar tradisional = eceran), `tipe_laporan=1` (harian),
  per province. No key, no login.
- 2026-09-16: 310/380 provincial observations live (31 provinces x 10 groups).
  Source-empty that day: Kepri, Kalbar, Kaltara (`{"data":[]}` — intermittent,
  they usually serve data) plus the 4 post-2022 Papua provinces (93–96:
  Papua Selatan/Tengah/Pegunungan/Barat Daya) PIHPS never surveys — no BI
  `province_id` exists for them. Live snapshots leave those cells empty
  (no mock fill); `nationalAvg` averages only real PIHPS prices.
- History depth (verified 2026-09-17): earliest served date is 2017-03-27.
  2014 through mid-March 2017 return `{"data":[]}`. Format is stable across
  years: same ten `level == 1` categories, same `d/m/yyyy` column header.
- Historical coverage was previously described as a complete raw backfill, with
  omitted dates classified as holidays. The October audit could not recover
  those raw HTTP responses, so that completion claim is withdrawn. The pinned
  derived archive proves observations, not successful checks of every scope.
  Its 23 omitted weekdays remain unknown. See the audited recovery workflow below.
- The CLI accepts a date, inclusive date pair, or year. It skips saved dates
  unless `--force` is supplied. Forced retries retain previously observed cells
  when a scope fails or loses cells. Exhausted HTTP/JSON retries are errors,
  never confirmed emptiness; failures leave resumable results and exit nonzero.
  A full-date HTTP outage waits 60 seconds before the next date in this CLI only.
  `pnpm run manifests` rebuilds per-date status from validated raw files.
  `pnpm run normalize` writes `data/snapshots/coverage.json`, including partial
  failures and the newest fully verified live date. Legacy files without scope
  statuses remain unverified. Corrupt raw files stop processing before replacement.
- Panel catalog API (`api-panelhargav2.badanpangan.go.id`) times out from some
  networks. When it does, `scripts/scrape-panelharga.mjs` synthesizes
  `provinces` (in-repo 38-province list) and `cms_eceran` (join-relevant ids)
  into `data/raw/panelharga-*.json` with a `catalogSynthesized` provenance
  flag instead of failing the pipeline. The join only needs `national_id`
  values plus eceran commodity ids, so prices are unaffected.

**Panel Harga catalog (metadata)** — `scripts/scrape-panelharga.mjs`

- `provinces?search=` — 38 provinces (IDs match Kemendagri `REGION_CODE`)
- `cms/eceran` — 27 eceran (konsumen, `level_harga_id=3`) commodities with units
- `cms/produsen` — 18 produsen commodities
- `cms/config/keterangan?level_harga_id=3` — HET/HAP footnotes

Daily per-province price endpoints (`front/harga-pangan-table`,
`front/harga-peta-provinsi`, `front/table-rekapitulasi`) return
`401 Unauthorized` — the embedded `x-api-key` in the public bundle is rotated
server-side. The scraper records the 401 and continues; no credential bypass.

## Optional Panel Harga integration (manual parallel track)

PIHPS is already live. These steps concern the separate Panel Harga source,
which remains gated by registration/access; they are not prerequisites for
serving official PIHPS data or evidence that the daily Worker is merely proposed.

1. Register at https://webapi.badanpangan.go.id/register (needs
   Nama/Email/No.Telp/Lembaga/Dokumen), wait for Pusdatin approval, copy the
   `X-Authorization` key if developing a separate Panel Harga importer.
2. The monthly Open Data CSV is available through a survey form and SAPA.
   `pnpm run normalize` does not import this CSV, and the daily Worker does not
   ingest Panel Harga prices. Any future importer must validate and label
   Panel Harga observations separately from PIHPS and sample data.

## Semantics (PIHPS FAQ)

Eceran traditional-market survey, Mon–Fri 09:00–11:00 WIB, published ~13:00.
Province price = mean of surveyed kab/kota; national = mean of all.
Units Rp/kg except cooking oil Rp/liter. Weekend/holiday UIs show the last
trading day labeled as such.

## SP2KP HNT (national terigu, kedelai impor, ikan kembung, tahu and tempe)

A separate national series from Kemendag SP2KP, shown in its own panel on Peta.
It is not PIHPS, not a provincial price and not the app's derived national mean.

- `scripts/sp2kp-cli.mjs fetch --from --to` makes one public, keyless request per
  variant to `/report/api/hnt/history-series` (`tanggal_start`, `tanggal_end`,
  `variant_id`) and stores the response under `data/raw/sp2kp/`. No credentials,
  no `Referer`, no retry, at most 366 days per run.
- Variants: Tepung Terigu = 26 (kode 119001), Kedelai Impor = 48 (kode 120001),
  Ikan Kembung = 30 (kode 123001), Tahu Putih = 35 (kode 120003), Tempe Bungkus
  = 36 (kode 120004), all `kg`. The variant, not the commodity, carries impor/lokal.
  SP2KP's About page lists them as "Kembung", "Tahu Mentah Putih" and "Tempe
  Kedelai", each Rp/kg. HNT exists for all five from 2 February 2026.
- Not available nationally: Ikan Tongkol, Ikan Bandeng and Ikan Teri return
  `data: null` from the HNT endpoint (provincial means only, also republished on
  KKP Portal Data as "tipe data Kemendag"). Garam Halus (41) has an HNT series and
  is not shown. Bapanas Panel Harga carries ikan kembung and garam, but its daily
  API needs registration and its monthly Open Data goes through SAPA; neither is
  used. Tahu and tempe are never derived from kedelai prices.
- `scripts/sp2kp-cli.mjs plan` validates every stored response, requires an
  explicit read-only local baseline and writes guarded SQL plus a report. It
  never applies SQL. The operator applies to a local D1 only.
- HNT is a weighted national figure. The SP2KP About page states that province,
  kab/kota and market prices are simple arithmetic means and that the national
  figure is not "harga tunggal yang berlaku di seluruh daerah". The dashboard
  footnotes the HNT method "Per Februari 2026"; earlier values are refused.
- Missing days (weekends, holidays) have no row and are never zero. A newer
  observation with a different price replaces the stored value and is logged in
  `sp2kp_national_revisions`; older evidence cannot apply.
- Opt-in scheduled refresh: the Worker declares one cron, `0 12 * * MON-FRI`
  (12:00 UTC = 19:00 WIB), which runs this job first when enabled, then PIHPS
  ingest. The SP2KP
  job is disabled by default by the plain var
  `SP2KP_REFRESH_ENABLED = "false"` in `wrangler.toml`; only the exact value
  `"true"` enables it. When it is off, PIHPS still runs. When enabled, one weekday run makes five sequential keyless
  requests for the inclusive 7-day Jakarta window (`max(2026-02-01, today - 6
  days) .. today`), validates with the same rules, writes only the SP2KP tables
  plus a sanitized `job_runs` row (`source_id='sp2kp-hnt'`), and rejects on
  failure with no partial writes. Raw response bodies are not stored in the
  Worker, and the job never backfills older history. No production activation or
  live scheduled fetch exists; activation requires written confirmation of
  automated API access (MONI-31) and separate deployment authorization. See the
  [SP2KP HNT runbook](docs/operations/sp2kp-hnt.md) for activation, disabling and
  failure observation.
- Stored in `sp2kp_national_prices` and `sp2kp_national_revisions`; a scheduled run
  also records its own `job_runs` rows with `source_id='sp2kp-hnt'`. These tables
  have no region column and no reference to a PIHPS-owned table. See the
  [SP2KP HNT runbook](docs/operations/sp2kp-hnt.md) for limits and commands.
- Terms: the Satu Data Kemendag terms name "Harga pada SP2KP" as open data and
  allow reuse with attribution ("Sumber: Portal Satu Data Kementerian Perdagangan
  (satudata.kemendag.go.id) – [Tahun], diolah kembali oleh …"). They govern the
  portal, not the SP2KP API itself; see the runbook. The Peta panel shows that
  attribution, "diolah kembali oleh Monitor Pangan", for all five variants.
- Not verified: whether a published past date is ever revised, and the endpoint's stability beyond the passes made on 15 December
  2026. The scheduled job is checked in but default-off; no production activation, remote write or live scheduled fetch exists for this source.

## Laporan harga warga

Citizen reports live in `laporan_warga` and the R2 bucket
`monitor-pangan-laporan`. They never enter `prices_daily`, the PIHPS map,
Grafik, or Daya Beli.

Secrets stay out of the repo. Set them with Wrangler, each value at least 32
random bytes where noted. These commands update remote Worker secrets and
require a separately authorized production configuration change; none ran here:

```sh
rtk pnpm exec wrangler secret put ADMIN_EMAIL
rtk pnpm --silent admin:credential | rtk pnpm exec wrangler secret put ADMIN_PASSWORD_HASH
rtk pnpm exec wrangler secret put ADMIN_SESSION_SECRET
rtk pnpm exec wrangler secret put TURNSTILE_SECRET
rtk pnpm exec wrangler secret put TURNSTILE_SITE_KEY
rtk pnpm exec wrangler secret put R2_ACCOUNT_ID
rtk pnpm exec wrangler secret put R2_ACCESS_KEY_ID
rtk pnpm exec wrangler secret put R2_SECRET_ACCESS_KEY
```

Admin sign-in, the session secret, the rate limiter and the staged rollout are described in [docs/operations/admin.md](docs/operations/admin.md); `ADMIN_SESSION_SECRET` must be at least 32 characters and `ADMIN_SECRET` is no longer read. `R2_BUCKET_NAME` is the non-secret
var `monitor-pangan-laporan` in `wrangler.toml`. Local values belong in
`.dev.vars`, which is gitignored.

Photos land at `pending/<id>.jpg` and move to `decided/<id>.jpg` when a report
is approved or rejected. The move writes a new `decided/` object just before
`reviewed_at` is saved, and a takedown rewrites it with a new `reviewed_at`, so
both clocks start at the decision, not at the citizen's original upload. A
takedown after the cutoff, or when the object is already gone, does not
rewrite it; the report keeps its decision and loses only the photo link.

- The Worker stops serving a decided photo 30 days after `reviewed_at`, on
  `/foto/:id` and on the signed-in `/api/admin/foto/:id`, even if the object
  still exists. The public cache lifetime is cut so it never outlasts that
  cutoff. `hasPhoto` uses the same cutoff.
- A pending photo stops being served to moderators 30 days after the report's
  `submitted_at`. The queue then shows "Foto kedaluwarsa" instead of the photo,
  and the report can still be approved or rejected. Deciding it keeps the
  status, evidence and note, but the photo is not copied to `decided/` (that
  would start a new 30-day window). The photo link is cleared and the pending
  object is removed, as after any decision. Re-sending the same report after
  the cutoff gets no upload URL. A decision made before the cutoff still
  copies the photo, which is then public for 30 days after `reviewed_at`.
- `r2-lifecycle.json` has two rules: `decided/` and `pending/` objects are
  deleted 30 days (2,592,000 seconds) after the object was written. R2 usually
  removes them within 24 hours of that. A pending object is written by the
  browser upload after `submitted_at` (the upload URL lasts 600 seconds), and
  an early re-send can rewrite it later still. A decided object is written
  just before `reviewed_at` is saved. So the Worker cutoff always comes first,
  and the rules only remove the bytes. There is no retention cron.

Rollout order: deploy the Worker and queue notice first, then apply the rules.
Applying the `pending/` rule first would leave moderators with broken photos
and no explanation. Applying the rules is a remote R2 mutation that needs
separate authorization, and this change did not run it:

```sh
rtk pnpm exec wrangler r2 bucket lifecycle set monitor-pangan-laporan --file r2-lifecycle.json
```

The browser PUTs the JPEG to R2, so the bucket also needs a CORS rule that
allows `PUT` with `content-type` from `https://monitor.naufaldi.com`.
`r2-cors.json` is that rule. Apply it yourself; this change does not run it:

```sh
rtk pnpm exec wrangler r2 bucket cors set monitor-pangan-laporan --file r2-cors.json
```

A Free WAF rate limit on `POST /api/laporan` (per IP, 10 seconds, Block) is
dashboard-only and is not applied here.

## Audited historical recovery (19 October 2026)

Daily repository synchronization now has a separate
[incremental archive runbook](docs/operations/pihps-archive-sync.md).
It preserves the audited base described below and exports new/changed official
D1 observations into reviewed `data/history/pihps/updates/` files. Corrections
use a change sequence rather than a latest-survey-date cursor. Export retries
do not fetch PIHPS again. Source completion, successful ingestion, publication
to a PR and merge into `main` remain distinct evidence. The workflow is disabled
until explicitly configured and activated; production deployment and actual
scheduled-event verification remain pending.

The production audit found 8,040 official provincial observations on 24 dates,
2026-09-16 through 2026-10-19, and no earlier rows. This is dated production
evidence, not a current remote query. The tracked recovery archive now lives in
[`data/history/pihps/`](data/history/pihps/README.md). Its derived source is
pinned to commit `ef85f27904b044bd343a56dcdd77a46d28eb1205`, paths
`public/series/2017.json` through `2026.json`. The version-1 archive manifest
records original and output hashes, ranges, observation/null counts and unknown
weekdays. Validation checks Effect schemas, unique keys and recomputed counts.
The original HTTP responses remain unavailable. Use Node 24 for
these CLI commands (`node:sqlite` reads explicitly selected local databases).

The repair interval is **2017-03-27 through 2026-09-15 inclusive**: 2,449 observed
dates and 791,426 provincial cells. September 16 onward is excluded because ten
region-64 observations disagree with the current bundle. Archived national
columns are ignored. Current national values still use the mean of observed
provinces rounded to Rp 50. Every recovered observation retains its original
`git:<commit>:public/series/<year>.json` provenance in `raw_ref`.

A clean checkout contains the complete audited archive; fetching the old commit
or recovering ignored files is no longer required. The repository owns durable
history, and D1 serves the application. Keep the archive outside the frontend
bundle. The yearly JSON totals 5,614,856 bytes; observation-per-line arrays would
use 31,418,501 bytes. Plain columnar JSON preserves nulls and stays reviewable.

Validate and rebuild deterministically, then use a complete local baseline for
SQL and a JSON dry-run report:

```sh
rtk pnpm history:pihps:validate
rtk pnpm history:pihps:rebuild
rtk git diff --exit-code -- data/history/pihps
rtk proxy mkdir -p data/repairs
rtk pnpm exec wrangler d1 execute monitor-pangan --local --file db/schema.sql --json
rtk proxy pnpm exec wrangler d1 execute monitor-pangan --local --command 'SELECT * FROM prices_daily ORDER BY date, commodity_id, region_code, level' --json > data/repairs/prices-before.local.json
rtk pnpm history:pihps:restore --from 2017-03-27 --to 2026-09-15 --target local --dry-run --existing-json data/repairs/prices-before.local.json --out data/repairs/historical.sql
```

The baseline must be one complete `SELECT * FROM prices_daily` Wrangler
`--json` result, not an empty stand-in. The actual audit baseline hash is
`dfe4dc08f27bf4cff81d98d444acf4a8ac9a042fba03b4942443e98a6c26cdee`.
For another environment, export its complete table with an explicit
`rtk pnpm exec wrangler d1 execute monitor-pangan --local` or `--remote` target and
`--command 'SELECT * FROM prices_daily ORDER BY date, commodity_id, region_code, level' --json`.
Use the exported JSON as `--existing-json`. A static export describes only the
snapshot time; regenerate immediately before any separately authorized apply.
`--target remote` labels a dry run for a remote baseline and never applies SQL.

Inspect `data/repairs/historical.sql.report.json` before applying locally. The
initial 19 October 2026 dry run had 791,426 planned inserts, zero updates, 8,040
existing rows preserved, zero coverage changes and 23 unknown omitted weekdays.
A new baseline after import instead reports those historical rows unchanged.
Derived observations have no
original request statuses, so **none of the 2,449 dates creates `source_days`
completion markers**. Current ingestion owns existing source-day/job metadata.
There is no weekly full-history cron.

The original #36 local validation used the commands below (dated evidence; no
production writes). Current archive restoration evidence is recorded in
[issue #37 verification](docs/qa/issue-37/verification.md):

```sh
rtk pnpm exec wrangler d1 execute monitor-pangan --local --file db/schema.sql --json
rtk pnpm exec wrangler d1 execute monitor-pangan --local --file data/repairs/historical.sql --json
rtk pnpm exec wrangler d1 execute monitor-pangan --local --file data/repairs/historical.sql --json
```

The combined local database has **799,466 cells on 2,473 dates**, with the original
8,040 newer rows, 23 source-day markers and 55 jobs unchanged. Both historical
beras fixtures match all 38 province cells, including four nulls each:
2018-10-09 has 34 prices and national Rp 11,700; 2025-10-30 has 34 prices and
national Rp 15,750. Applying the same SQL again preserves counts and canonical
row checksum `b631938aca4c5cfe514b73f29b512bef9a7270504c343e51e9f9e855f12c3274`.
See [local import evidence](docs/qa/pr12/history-import.json) for hashes and results.
Wrangler emitted a workerd hash-table-collision warning during bulk imports;
all statements succeeded and row/fixture checks found no mismatch. The final
SQL replay changed zero rows and emitted no warning.

Discover the intended local SQLite file, then reproduce the complete checksum
and both 38-cell fixture comparisons with the read-only QA helper:

```sh
rtk rg --files --hidden --no-ignore .wrangler/state/v3/d1 -g '*.sqlite'
rtk pnpm exec node docs/qa/pr12/verify-history.mjs /absolute/path/to/local-d1.sqlite data/repairs/prices-before.local.json
```

The checksum helper needs the retained pre-import baseline. The dated evidence
used a session-specific `.superpowers` export; future operations use the durable
ignored `data/repairs` path above. A post-import export cannot prove first-import
preservation.

A dry run against an explicit SQLite file reads prices and source-day metadata
without writing the file. Locate the intended `.sqlite` file under the local
Wrangler state directory and supply its full path:

```sh
rtk pnpm history:pihps:restore --from 2017-03-27 --to 2026-09-15 --target local --dry-run --existing-db /absolute/path/to/local-d1.sqlite --out data/repairs/historical-repeat.sql
```

After the local import this reports zero inserts/updates and 791,426 unchanged
observations. SQL uses multirow statements below 90 KB, preserving a margin under
D1's 100 KB statement limit. Existing PIHPS values win, including any disagreement
listed in `differingOfficial`; other-source primary-key conflicts abort planning.
The emitted SQL also rejects later other-source collisions atomically within
each statement, using an intentional invalid-JSON expression in that conflict
branch. A runtime `malformed JSON` error here means stop and regenerate the
conflict audit. Earlier completed chunks remain safely resumable. Reapplying
known official keys causes no price updates.

Other supported seed inputs use the same mandatory `--from`, `--to`, `--target`,
`--dry-run`, baseline and `--out` options: `--raw-dir data/raw`,
`--snapshot <file>`, a positional year for `data/snapshots/<year>.json`, or the
latest snapshot when no input selector is supplied. Only official PIHPS eceran
observations pass validation. Verified original raw scopes can generate
`live`/`pending`/`empty` source-day metadata; partial errors and preserved fallback
cells cannot. The raw `fetchedAt` must be canonical UTC ISO (whole seconds or
three-digit milliseconds). Its date in Asia/Jakarta determines emptiness:
zero-cell checks on their survey day remain `pending`, even when imported later;
only successful checks after that date establish `empty`. Positive observations
remain `live`, and empty retries preserve existing live markers and cells.
Out-of-order replay also preserves confirmed `empty` against weaker `pending`
evidence and retains the latest check instant. Whole-second and millisecond
timestamps are compared as instants, so equivalent formats cause no writes.
Dry-run coverage counts use the same transition as SQL; a newer marker written
after planning is protected by the SQL guard and requires a fresh dry run for
updated counts. Another source's day marker does not count as PIHPS coverage.
A price-JSON baseline requires a separate `--coverage-json` complete
`SELECT * FROM source_days` export for exact coverage-change counts. Snapshots
without original scopes import observations only. No repair touches
`laporan_warga`, deletes observations, updates newer dates, or appends job runs.

The trend query previously used the date-leading primary key, scanning every
commodity/source in the range. Local `EXPLAIN QUERY PLAN` now selects
`prices_daily_trend (commodity_id, source_id, level, date)` with equality on the
first three columns and a date range. Both `db/schema.sql` and the Worker cold
migration create this measured index.


## Validated local Worker verification

The [19 October runtime evidence](docs/qa/pr12/runtime-verification.md) exercises
built assets through real local Wrangler/D1 on port 8787, including both archive
fixtures, sparse pagination, explicit error/empty states, retry and request races,
and desktop/390px screenshots. A D1 compound-SELECT incompatibility found during
this check was fixed with sequential indexed health reads. The
[controlled scheduler record](docs/qa/pr12/cron-verification.md) verifies Friday,
Monday, delayed publication and failed-run outcomes without live source HTTP.

Follow the [PIHPS runbook](docs/operations/pihps.md) for repeatable setup and
read-only auditing. The separate [production rollout checklist](docs/qa/pr12/production-rollout.md)
requires fresh target baselines, actual account quota/tier verification, reviewed
scoped repair SQL, and authorized deployment plus real trigger/event readback.
Production history and corrected triggers remain unapplied; local seeds do not
establish remote readiness.
