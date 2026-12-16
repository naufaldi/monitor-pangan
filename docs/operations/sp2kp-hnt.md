# SP2KP HNT operations (national terigu, kedelai impor, ikan kembung, tahu and tempe)

Current code: [`scripts/sp2kp-cli.mjs`](../../scripts/sp2kp-cli.mjs),
[`scripts/sp2kp-hnt.mjs`](../../scripts/sp2kp-hnt.mjs),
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

Nothing here runs on a schedule. The Worker only reads; the importer is a CLI an
operator runs on purpose, and it writes to a local database only.

## Storage ownership

| Store | Owner and evidence |
| --- | --- |
| D1 `sp2kp_national_prices` | One current value per date, commodity and source. Positive integer Rp/kg, refused by the table itself since schema version 3, `fetched_at` of the evidence behind that value, `revision` starting at 1. No region column and no reference to a PIHPS-owned table. |
| D1 `sp2kp_national_revisions` | Append-only log: one row per revision with the price and the evidence time. A correction never erases the earlier value. |
| `data/raw/sp2kp/` | Ignored local source responses, exactly as received, one file per variant and range. A refused response is kept as evidence. |
| `data/repairs/` | Ignored planned SQL and reports for a local apply. |

Commodity ids are validated against `SP2KP_COMMODITIES` when a row is planned and
when it is read. A row for another source id, or an unknown commodity, is never
returned. The PIHPS tables, `source_days`, `job_runs` and `pihps_fresh_state` are
not written by an SP2KP import.

From schema version 3 both tables refuse anything but a positive integer price, on
insert and on update: a `CHECK` in the table definition, and triggers that carry
the same rule onto a database created before that version. A row written earlier
with another value is left in place and keeps failing the read closed; delete that
row and import the day again.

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
refused; a request that fails stores nothing for that variant.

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
supplies the evidence; two different prices for one day are refused.

## Source limits

- **Endpoint.** `GET https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series`
  with `tanggal_start`, `tanggal_end` and `variant_id`. It is public and keyless,
  but undocumented and unversioned: the path was read from the public dashboard's
  own requests and can move with a deploy. No `Referer`, cookie or token is sent.
- **Rate limit.** The gateway reports `X-Ratelimit-Limit: 100` per minute. One
  fetch run makes five requests.
- **Method date.** The dashboard footnotes the HNT method "Per Februari 2026" and
  the About page says the earlier national figure used a different mean. Values
  before 2026-02-01 are not stored as HNT.
- **Level.** SP2KP describes monitoring "di pasar tradisional dan titik pantau
  lainnya". The UI does not call HNT "eceran", because the source does not state
  a retail level for it.
- **Scope.** Only the national HNT figure for variants 26, 48, 30, 35 and 36 is
  stored. Ikan Tongkol (20), Ikan Bandeng (24) and Ikan Teri (23) have no HNT: the
  endpoint answers `data: null` for them, so they are not in the catalog. Garam
  Halus (41) has an HNT series but is not part of this panel.
  Province, kab/kota and market data use other endpoints and other statistics and
  are not imported.
- **Terms.** The Satu Data Kemendag terms
  (https://satudata.kemendag.go.id/syarat-ketentuan, read 16 December 2026) name
  "Harga pada SP2KP" among the portal's data, declare that data *Data Terbuka*, and
  allow reuse and commercial use with attribution in the form "Sumber: Portal Satu
  Data Kementerian Perdagangan (satudata.kemendag.go.id) – [Tahun], diolah kembali
  oleh …". Those terms govern the portal; the values here come from SP2KP's own
  public API, which the portal FAQ says it is directly connected to. No separate
  terms were found on the SP2KP pages inspected. The Peta panel carries that
  attribution for every variant it shows, dated by the newest survey year shown
  (or the current year while no observation is shown), ending "diolah kembali
  oleh Monitor Pangan".
- **Not verified.** Whether a published past date has ever been revised; whether
  the endpoint keeps working without `Referer` beyond the passes made on 15
  December 2026; any provenance field equivalent to `raw_ref`.

## Not done

No schedule, no Worker-side ingestion, no remote database write, no production
change and no deployment. The panel reads whatever a local import stored.
