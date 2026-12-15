# MoonBoard catalog import

How a MoonBoard capture becomes rows in production: the three scripts, the order
they run in, what each of them refuses to do, and how to read the counters.

The scripts import a capture manually. The packaged library also supports
[comparing two full captures](#daily-catalog-comparison) for scheduled imports.
`packages/moonboard-sync` covers gym locations only.

## The capture

A capture is a directory of seven JSON files, one per board, each shaped
`{ count, holdsetup, problems[] }`, plus a separate beta-video JSON keyed by
problem id. They come from the private capture tooling. They are large — roughly
260 MB for the catalog — and are **not committed**.

`HOLDSETUP_TO_LAYOUT` in `packages/db/src/moonboard-catalog/catalog-helpers.ts` maps
the app's `holdsetup` ids onto our layout ids:

| holdsetup | Board | Layout | Angles |
| --------: | ----- | -----: | ------ |
| 1 | MoonBoard 2016 | 2 | 25° / 40° |
| 15 | MoonBoard Masters 2017 | 4 | 25° / 40° |
| 17 | MoonBoard Masters 2019 | 5 | 25° / 40° |
| 19 | Mini MoonBoard 2020 | 6 | 40° |
| 21 | MoonBoard 2024 | 3 | 25° / 40° |
| 22 | Mini MoonBoard 2025 | 7 | 40° |
| 23 | MoonBoard 2010 | 1 | 40° |

**Check the capture's own handoff notes before importing.** Captures are produced
in stages and not every directory is finished; the capture tooling marks the ones
that must never be imported. A partial capture looks exactly like a complete one
to these scripts.

## Order of operations

Each step depends on the one above it. Run them in this order.

```sh
# 0. Point at production without putting the connection string in your shell history.
cat > /tmp/prod-db.env <<'ENV'
DB_URL="op://Boardsesh/DATABASE_URL/notesPlain"
ENV

# 1. Rehearse. Writes everything, commits nothing.
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:import-moonboard-catalog' /path/to/catalog --dry-run \
    --report-json /tmp/moonboard-import-report.json

# 2. The real import.
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:import-moonboard-catalog' /path/to/catalog \
    --report-json /tmp/moonboard-import-report.json

# 3. Derive required_set_ids for the climbs step 2 inserted.
op run --env-file=/tmp/prod-db.env -- vp run db:backfill-moonboard-set-ids

# 4. Beta videos. Needs step 2's alias rows to resolve problem ids.
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:import-moonboard-beta-links' /path/to/beta-video-links.json --dry-run
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:import-moonboard-beta-links' /path/to/beta-video-links.json

# 5. Read-only: which listed climbs does the capture no longer back?
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:report-moonboard-withdrawn' /path/to/catalog \
    --previous /path/to/previous-catalog --out withdrawn.csv
```

`DB_URL` is what targets production. It beats the dev-db value `db-connection.ts`
dotenv-loads, which `DATABASE_URL` would not — always use `DB_URL`.

The catalog and beta-link tasks are **package-scoped**: plain
`vp run db:import-moonboard-catalog` resolves no task. `db:backfill-moonboard-set-ids`
is registered at the root, so it takes the short form.

## Step 2: the catalog import

`packages/db/scripts/import-moonboard-catalog.ts` parses the flags; the import
itself is `packages/db/src/moonboard-catalog/import.ts`. One climb row per problem
(angle-agnostic, like Kilter and Tension), one `board_climb_stats` row per graded
angle. One transaction per board file, so a crash leaves completed boards
committed and the whole thing is idempotent on re-run.

**It merges in place and never deletes.** A capture re-keys identities, so
matching happens on `(layout_id, hold_fingerprint)` — recomputed live from
`board_climb_holds` — with a case-insensitive name tie-break. A match reuses the
existing UUID so ticks, favourites and URLs survive. Stats upserts are monotonic:
they never overwrite a grade with null or shrink an ascent count.

### Reading the counters

| Counter | Meaning | Expected |
| --- | --- | --- |
| `matched` | merged onto a climb that already existed | most of the capture |
| `inserted` | genuinely new problems | the capture's growth since last time |
| `foldedInBatch` | two problems in one file share holds and collapsed onto one climb | a handful |
| `withdrawn` | upstream marked the problem deleted | see below |
| `skippedProblems` | not importable at all (withdrawn, holdless, or no graded angle) | small |
| `skippedAmbiguous` | several listed rows already share the holds | **0** |
| `skippedDrifted` | hold-match miss, but the problem already owns rows | **0** |
| `skippedHijacked` | merging would repoint other rows the problem owns, listed or not, or a method variant conflicts (see below) | a handful |
| `aliasedVariants` | method variant of a listed twin: nothing of its own written (see below) | a handful |

`skippedDrifted` above zero means a problem's holds changed under a climb we
already imported — the import cannot tell that apart from a parser regression, so
it refuses. Diff the capture's `moves` against the previous one before doing
anything else. `skippedAmbiguous` above zero on a migrated database means a
cross-problem duplicate group needing manual dedup. A `skippedHijacked` problem
whose owned row is unlisted may be a merged duplicate that never got its
redirect. The `moonboard_dedup_alias_repair` migration restores the unambiguous
ones, after which the next import run picks the problem up; any left after that
need reconciling by hand. The migration takes the import's run lock, so it fails
without writing anything if an import is running when it deploys; deploy again
once the import finishes.

**Method variants.** MoonBoard sometimes publishes one set of holds twice: once
with the default method and once with another, such as "No kickboard". When the
variant already owns an old unlisted row, the hijack guard used to skip it and
its logbook entries never resolved. A brand-new variant, and one whose ids an
earlier ordinary merge redirected to the twin, had its stats written over the
twin's. The import now treats all three as the twin's climb (`variants.ts`). It
writes aliases from the variant's ids, and from its own old rows, to the twin
with source
`moonboard-catalog-variant:<method>`, for example
`moonboard-catalog-variant:method_no_kickboard`. The variant's name,
grade and stats are not written; the twin keeps its own. Every condition
must hold, or the usual guards decide:

- its holds match exactly one listed climb on the same layout, and that
  climb's own row has those holds on that layout (a listed row with the holds
  that only redirects to the climb does not count);
- it has a method that the twin does not have. The twin's own problem decides
  when the catalogue file holds it, which it normally does, since one file
  covers one hold setup. That is the problem whose id-based or legacy uuid is
  the twin's, or, for a twin that kept an older importer's uuid, the one problem
  whose ids resolve to the twin and whose name is the twin's. Without it, the
  twin's stored row decides;
- the twin is not one of the problem's own rows and does not share its name. A
  listed row of the problem's own that already redirects to the twin does not
  count: it carries the problem's name, not the twin's;
- every row it owns, if any, is unlisted, on that layout, with the same holds
  and the same method, and resolves to itself or already to the twin;
- no other alias points at those rows;
- every id the run would write, including an id that has an alias but no climb
  row, has no alias yet or already resolves to the twin or to one of those rows.

A problem whose method matches the method of the twin's own problem in the file
is a plain duplicate, not a variant. It keeps the ordinary merge on every run,
whether or not its ids already resolve to the twin. Without the twin's own
problem in the file, a duplicate with the twin's stored method is skipped (see
below).

Any of the problem's ids that already resolve to the twin or to one of its own
old rows, such as a legacy alias at an angle it is no longer graded at, take the
variant source too, and every one points straight at the twin. If a problem
aliased as a variant stops qualifying later (a relabelled method, or a twin that
gains the same method), it is counted in `skippedHijacked` and left alone rather
than merged over the twin. An alias that goes back to an ordinary source drops
the variant source.

Four more cases are counted in `skippedHijacked`, with or without the opt-in,
and change nothing, with a warning that names the problem and the ids involved:

- the holds reach the twin only through another listed row's redirect, and the
  twin's own holds or layout differ;
- an id the run would write already resolves to another climb or into a cycle;
- the file does not hold the twin's own problem, and the twin's stored row
  already carries the variant's method. That can be the twin's own method,
  which makes the problem a duplicate rather than a variant, or a stale one an
  earlier ordinary merge of this or another variant left behind. The importer cannot tell
  them apart, so it merges neither. A duplicate with the same method, brand new
  or merged onto the twin by an earlier run, is skipped this way too, until the
  twin's own problem is back in the file or it is reconciled by hand;
- an earlier ordinary merge already redirected its ids to the twin, but a row it
  owns does not qualify: no method (a row imported before methods were stored),
  another method, other holds, or listed. The hijack guard cannot see rows that
  already redirect to the twin, so a merge would write the problem's stats,
  method and description over the twin's again. This is skipped on every run
  until those rows are reconciled by hand.

A variant with no row of its own and no alias at the twin yet is recognised on
its first run too, so its stats never reach the twin. Older imports sent it
through the ordinary merge; recovery from that is described below.

On full imports the command line enables `aliasMethodVariants`. Other full
import callers can opt in. Without the option the importer still recognises
variants and keeps their stats off the twin.

Daily comparisons always stage aliases for new or changed variants. The twin
keeps its own grades, even when a variant has more ascents or a different
angle. If both appear for the first time in a capture, the default problem
is staged first. When two different methods qualify and neither a listed
nor a default twin exists, stop for review. The digest covers the selected
alias keys, previous and proposed destinations and method sources. The transaction verifies all three, including on replay.
A method change on either problem can turn a former ordinary duplicate into a
variant. Recompute the winning grade and mark the former duplicate's aliases.
An unrelated edit to a twin does not backfill unchanged variants. A changed
variant with an unsafe redirect blocks the setup.

Deploy the variant-aware logbook worker and the variant tick note grant before
enabling daily writes. Reapply the catalog writer grants for reading and
updating `board_climb_aliases.source` as well.

A variant never keeps its twin listed either. If the twin's own problem is
withdrawn while the variant is still published, a full import unlists the twin,
and a daily comparison holds the withdrawal back until someone reconciles it by
hand. Once the twin is unlisted, the variant's holds match no listed climb. A
problem an earlier run aliased as a variant is then counted in
`skippedHijacked` on every run and left alone, so it never gets a climb of its
own and its ids keep resolving to the twin until someone reconciles it by hand.
The same holds for a problem with a method whose ids an earlier ordinary merge
redirected to an unlisted climb with its holds and layout, whatever source
those aliases carry.

If an earlier run merged a variant onto its twin through an ordinary redirect,
recovery is only partly automatic. The merge never renamed an existing climb.
The next run whose file holds the twin's own problem keeps the variant's stats
off the twin and writes back the twin's method, description and benchmark grade.
It writes back the grade, difficulty average and upstream quality only where the
twin's own value is set: the stats upsert keeps the stored value when the
incoming one is null, which happens for an unmapped grade or a problem nobody
has rated (a rating of 0). The variant's value then stays. In that same run the
variant is aliased (opted in) or left alone (not opted in) if it has no row of
its own or its rows qualify, and skipped otherwise. Without the twin's own
problem in the file the twin keeps the variant's method, and the variant stays
skipped. A variant whose row has no method, another method, or is listed stays
skipped until that row is reconciled by hand. Ascent counts do not recover: the
stats upsert keeps the greater of the stored and incoming
`upstream_ascensionist_count`, so an inflated count, the `ascensionist_count`
built on it and the weight it gives the quality blend stay until corrected by
hand. A stats row at an angle the twin is not graded at
stays as well.

The logbook import reads the method from the alias source and adds a short line
to the tick's comment naming the variant's method (see "Method variants" in
`docs/backend/moonboard-migration.md`). Run the opt-in import only after a
logbook worker with that change is live, and after its migration and grant (same
doc, "Database login"). An older logbook import does not read the alias source:
it sends each variant entry, new or matching a climber's tick, to the twin,
inserts or claims the tick with no line, writes the receipt and counts nothing,
so no later run adds the line. Tick text, results and pairing are not affected.

A withdrawn variant does not unlist its twin through a variant alias: the
withdrawn pass ignores those. Its ids can still reach the twin through an
ordinary alias, left by an earlier ordinary merge that no opted-in run has
rewritten yet, or on any run without the opt-in, which never writes variant
aliases. The withdrawn pass then keeps the twin listed when the file holds the
twin's own problem and it is not withdrawn, even if this run staged nothing for
it. That holds for any climb a withdrawn problem reaches, not only a twin. When
the file does not hold the twin's own problem, the twin is unlisted.

Unmapped grades are reported by name. Add them to `MOONBOARD_GRADE_TO_DIFFICULTY`
in `moonboard-helpers.ts` and re-run; until then those configurations import with
a null grade, indistinguishable from an ungraded project.

### Unattended runs

A scheduler can call this script directly instead of a person watching the
output. It checks `--help` for both `--report-json` and `--dry-run` before ever
starting a real run, discards stdout/stderr, and reads the report back
afterward.

`--report-json <path>` writes a JSON summary once the run ends. The write is a
temp file plus a rename in the same directory, so a poller never reads a
half-written file. Before the run touches the database, the script also probes
that the report's directory actually accepts a write (creates and removes a
small file there) and refuses to start otherwise: a directory can exist and
still be read-only, and without this check that would only surface after every
board has already committed, when the final write has nothing left to fix. Any
stale report already at the path is then deleted, so a crash that happens
before this run gets to write its own report can never look like this run's
result. The shape is
`{ version: 1, dryRun, startedAt, finishedAt, boards: [...], totals: {...},
error?, failedFile? }`, where `boards` and `totals` mirror the per-board and
running counters described above, one entry per board file processed. `dryRun`
is the literal flag value the run was invoked with, not a guess, so a caller
can confirm a rehearsal never committed and a real run never rolled back.
`version` is fixed at `1` for now; a caller should reject anything else.

A report is written on success, on a `--dry-run` rollback, and on any failure
that happens once argument parsing has succeeded and the `--report-json` path
itself is valid: a bad or empty catalog directory, the run lock already held,
an unreachable database, and a failure partway through a board all produce a
report with `error` set. `failedFile` additionally names the board file that
was being imported when the failure happened, when there was one. Exit code is
75 when another run already holds the lock, so a scheduler can tell "someone
else is running this, retry later" apart from every other failure, which exits
1.

Before touching any board, the script takes a session-scoped Postgres advisory
lock and holds it for the whole run, releasing it in a `finally` block on every
path: success, dry-run rollback, or failure. If another run already holds the
lock, the new one exits without opening any transaction. This is what makes a
scheduler's retry loop safe, so two overlapping invocations never interleave
their writes, but only together with two other things. First, the script
disables postgres.js's default connection recycling (`max_lifetime: null`):
without it, a long-enough run has its connection silently closed and reopened
after 30-60 minutes, which drops the lock with no error raised, and every
board after that point writes with no mutual exclusion at all. Second, as a
backstop against that setting being lost or against any other unexpected
disconnect, the script re-checks that the lock is still actually held before
every board, TWICE: once cheaply before staging that board's records (skips
the work if the lock is already known lost), and once more, authoritatively,
as the literal first statement inside that board's own transaction. The second
check is what actually matters: staging can take long enough for a connection
drop to happen in between, and only a check that runs on the transaction's own
reserved connection is guaranteed to see whatever backend is about to do the
writing. Point `DB_URL` at a direct connection, never a transaction-pooling
proxy (PgBouncer transaction mode, a pooled Neon/RDS-Proxy endpoint): those
hand out a different backend connection per statement, so a session lock taken
through one protects nothing.

### Withdrawn problems

MoonBoard withdraws a problem by setting `dateDeleted` and rewriting the setter to
`MoonBoardSystem`, while still returning the row from the API. The importer skips
it **and stops listing the climb it owns**. Rows, holds, aliases, ticks and beta
links all stay, so a logbook entry still resolves — the climb just leaves search,
matching what the MoonBoard app shows.

A climb a still-published problem also resolves to is never unlisted. Two problems
sharing holds collapse onto one climb, and one of them being withdrawn says
nothing about the other. Nor is a climb whose own problem the file still
publishes, even when this run staged nothing for it (no graded angle, or a skip
guard): the climb's own problem is the one whose id-based or legacy uuid is the
climb's, or the one problem whose ids resolve to it and whose name is the
climb's.

A problem that **disappears from the API entirely** is a different thing, and the
importer does not act on it. The app's paginated endpoint filters rows out of its
own window, so absence from one capture is not proof of deletion. Step 5 reports
that group instead.

## Residual duplicate reconciliation (#5253)

The third dedup migration combines 0193's live hold-signature grouping with
0163's same-angle ascent policy. It includes angle-null catalog climbs. Only
listed, non-draft, single-frame catalog **roots** contribute; user-created climbs,
retired rows and existing redirects do not. Previously retired rows can still
carry stats already merged by 0163, so including them would count those ascents
twice. A listed redirect leaving a signature group blocks that group's merge.

The canonical is the member with the most own-angle upstream ascents, falling
back to its highest per-angle count when needed; ties use oldest creation date,
then UUID. Each stats angle stays separate. If every contributing stats row has
the same case-insensitive name and the same upstream count, use MAX. Otherwise
use SUM. Null counts count as zero; unknown names cannot prove a double import.
Grades and upstream quality keep the canonical's non-null values, filling gaps
from the member graded at that angle, then highest upstream count and UUID.
Boardsesh ascents and quality are recounted from the surviving tick history.

Climb rows, holds and ticks remain. Aliases and related content follow the
canonical; duplicate relationship rows follow 0193's existing collision policies
(latest vote, earliest favourite or playlist entry). Offline tombstones cover
removed stats and vacated local relationship keys. The semantic guard
`moonboard_residual_dedup_5253` prevents repeated application from adding counts
again, even if the migration filename is later renumbered.

Before applying, produce a **read-only** report against the target database:

```sh
op run --env-file=/tmp/prod-db.env -- \
  vp run '@boardsesh/db#db:report-moonboard-reconciliation' /path/to/catalog \
    --previous /path/to/previous-catalog --out reconciliation-before.json
```

The report uses one repeatable-read, read-only transaction. It lists each
ambiguous, drifted or hijacked problem with its candidate/owned UUIDs, redirects,
hold differences, per-angle upstream counts and tick/favourite/playlist/beta
usage. Group eligibility and the projected skip counts use the migration's
rules. An ambiguous problem can become a hijacked one after its matching group
merges: the projection makes that remaining conflict visible.

History compares both raw `moves` and parsed hold fingerprints. Token reordering
does not count as changed holds. Missing or unparseable historical moves are
reported as missing evidence, never as proof of an upstream edit. The report
does not change differing holds or repair conflicting ownership. It creates a
new JSON file with private permissions and refuses to overwrite an existing file.

Rehearse the migration and catalog import on a disposable database before
deployment. Measure the migration runtime: 0193's transaction-start sync-cursor
limitation still applies, so deploy in a quiet window or use a sync stability
window longer than that runtime. Apply the migration before importing the
capture again. Run this report afterward with a new output filename, compare
actual skips with the projection, and retain the differing-hold cases for a
separate repair. Do not force those problems through the importer guards.

The audited September 7 capture has unchanged raw moves for every problem ID
also present in the older `app-catalog` capture. That comparison rules out edits
between those captures; it does not establish how the older database rows got
their different holds. Captures marked incomplete in the capture handoff remain
excluded. Snapshot and alias distribution follow the normal schedules below.

## Step 3: `required_set_ids`

The importer leaves `required_set_ids` NULL. Until the backfill runs, new climbs
are invisible to the search set filter — the "I don't own the wooden holds" case.
The backfill is idempotent and reprocesses every MoonBoard climb, not just the new
ones, so it is safe to run whenever you are unsure whether it happened.

## From the packaged library

The catalogue import can run from the packaged library as well as the repo
script. `@boardsesh/db/moonboard-catalog` exports the same code the two scripts
call, so the run lock, the report-directory write probe and the report are
identical:

```ts
import { backfillMoonBoardRequiredSetIds, runMoonBoardCatalogImport } from '@boardsesh/db/moonboard-catalog';

// Both calls take the same connection settings.
const database = { databaseUrl: process.env.DB_URL ?? '', ssl: 'require' as const }; // ssl is optional

const { report, outcome, insertedClimbUuids } = await runMoonBoardCatalogImport({
  ...database,
  catalogDir: '/path/to/catalog',
  dryRun: true,
  reportPath: '/tmp/moonboard-import-report.json', // optional; the report is returned either way
});
// Boards commit one at a time, so a run that failed later still committed these.
if (!report.dryRun && insertedClimbUuids.length > 0) {
  await backfillMoonBoardRequiredSetIds({ ...database, climbUuids: insertedClimbUuids });
}
```

- `report` is the `--report-json` object described above.
- `outcome` is `completed`, `failed` or `lock-busy`; the script maps them to exit
  codes 0, 1 and 75.
- `insertedClimbUuids` lists the climbs from committed boards that were new. Pass
  it as `climbUuids` to recompute only those; omit `climbUuids` to recompute every
  MoonBoard climb, as the script does.
- Each call opens one connection of its own and closes it when done. It takes
  no client: the run lock lives on that session, and a shared pool would let a
  second run take the same lock.
- `databaseUrl` must name its host and database in the URL itself; a URL
  without a port means 5432. A missing, blank or partial URL, or one whose
  query string names a target (`?database=`, `?host=`, `?port=`), is refused:
  the import returns a `failed` report and the backfill throws. The host, port
  and database never come from `PGHOST`, `PGPORT` or `PGDATABASE`. The user and
  password still come from `PGUSER` and `PGPASSWORD` when the URL leaves them
  out.
- The library does not load `.env` files or force TLS. Put `sslmode` in the URL
  or pass `ssl`.
- `batchSize` for the backfill must be from 1 to 10,000.
- If the scoped backfill fails, run it again without `climbUuids`. It
  recomputes every MoonBoard climb and is safe to repeat.

### Daily catalog comparison

Use the packaged library with `MOONBOARD_CATALOG_DAILY_VERSION === 3`. The daily result includes
`changedProblemIds` and the actual `unlistings` with their owning problem IDs.
The digest covers both lists. Keep the details in the private review file and
log only counts. `unlistedClimbUuids` also includes hidden rows that need
verification on replay. Check
that export before passing daily options. Older packages ignore unknown options
and would run the ordinary import.

```ts
const setup = { ...database, catalogDir, holdsetup: 21 };
const rehearsal = await runMoonBoardCatalogImport({
  ...setup, dryRun: true, daily: { baselineDir },
});
if (rehearsal.outcome !== 'completed' || !rehearsal.daily || rehearsal.daily.unresolvedWithdrawals) {
  throw new Error('Review the setup before publishing');
}
// Keep the checked capture and digest together until all setups pass.
const result = await runMoonBoardCatalogImport({
  ...setup, dryRun: false, daily: { baselineDir, expectedDigest: rehearsal.daily.digest },
});
```

- **Input.** Call once per setup. The selected board file and its namesake
  in `baselineDir` must be complete captures. Use the last verified import as
  the baseline. The importer rejects partial captures, duplicate IDs and a
  decreasing version.
- **Matching.** Resolve owners and the winning stats against the whole current
  setup. Repeated identical hold states count once, matching the stored holds.
  A changed problem requires review if its move list parses to zero holds,
  assigns conflicting roles to a hold, or contains an unmapped nonempty
  grade on an importable configuration. Check the winning grade even if
  only another co-owner changed. Ungraded configurations stay skipped.
  An older import may have stored two rows for distinct move lists that
  differ only by repeated holds. The daily import can refresh existing stats
  when every row, problem and angle alias still proves the original ownership.
  It leaves those identities untouched. Other ambiguous changes require review.
  Only new or changed problems and their shared climbs qualify for
  writes. Missing problems stay listed. A missing co-owner blocks publication
  when another problem sharing that climb is withdrawn. If a missing
  problem owns a listed canonical row with no other alias proving that
  ownership, `unresolvedWithdrawals` blocks advancement immediately.
  This protects against a duplicate arriving after the owner disappeared.
  A broken redirect on any changed withdrawal also blocks publication.
- **Rehearsal.** The live transaction checks the captured input, destinations,
  existing catalog values and proposed write counts against the dry-run digest
  before commit. A mismatch requires a fresh comparison. Local ticks and votes
  still count toward totals. Repeating an unchanged import leaves catalog rows,
  aliases and sync timestamps alone.
- **Results.** The usual report counts the full capture. Read `daily.written`
  for actual writes and `insertedClimbUuids` for new climbs. A committed setup
  can need more work if the process stops before search filters are populated.
  Use `daily.affectedClimbUuids` to recover those needing set IDs, then check
  `daily.targets` by problem, angle and the winning `displayDifficulty`.
  Check `daily.unlistedClimbUuids` for
  withdrawals. Advance the baseline only after the full verification passes.

## Step 4: beta videos

`packages/db/scripts/import-moonboard-beta-links.ts` writes the Instagram clips
the app lists for a problem into `board_beta_links`.

Three things are deliberately **not** imported:

- **`thumbnail`** — the capture carries MoonBoard CDN URLs. The beta-video
  resolver discards any thumbnail that is not ours and caches its own copy to R2
  on first render, so a foreign URL would be dead weight that also makes the
  column lie about what we host.
- **`foreign_username`** — not in the capture. Same resolver fills it from live
  metadata.
- **`angle`** — MoonBoard beta is per-problem, and the `betaLinks` query never
  filters on it.

`board_beta_links_video_identity_unique` is a **global** partial-unique index: one
video attaches to exactly one climb across the whole table. So the importer
cannot simply insert a video for every problem that lists it. It:

1. processes problems in ascending id order, so a contested video is awarded
   deterministically and a re-run does not shuffle it;
2. checks that a problem resolves to a live climb *before* it claims a video, so
   an unresolvable low id cannot starve a resolvable higher one;
3. leaves alone any video already attached anywhere — it may have a tick and a
   cached thumbnail behind it.

Unresolved problem ids are reported. They almost always mean the catalog import
has not run yet.

> Imported links carry the import timestamp in `created_at`. The home "Fresh
> beta" strip orders by `created_at DESC` and bypasses its per-user cap for rows
> with no `foreign_username`, which these all have. They stay out of the strip
> while `thumbnail` is NULL, but they become eligible as thumbnails cache in. If
> the strip starts looking like an import dump, backdate them.

## Step 5: the withdrawn report

`packages/db/scripts/report-moonboard-withdrawn.ts` is read-only. It lists every
listed MoonBoard climb the capture no longer backs, with ascent count, Boardsesh
tick count and beta-link count, in three classes:

- `withdrawn-upstream` — a problem in this capture carries `dateDeleted`. Step 2
  already unlists these, so a non-empty bucket here means step 2 has not run.
- `vanished-from-capture` — present in the previous capture, absent from this
  one. Needs `--previous`.
- `no-catalog-alias` — no catalog problem resolves here at all. Mostly legacy rows
  from the pre-catalog imports, which are not evidence of deletion.

Without `--previous`, the middle class collapses into the last one and the report
says so. Always pass the previous capture directory when you have it.

**Run it after step 2, not before.** Every classification resolves a problem id
through `board_climb_aliases`, and the older MoonBoard importers never wrote
id-based aliases — before the catalog import has run over a database, roughly
half the capture resolves to nothing and those climbs pile into
`no-catalog-alias` looking like mass deletion. (On production before the
2026-09-07 import: 141,802 of 279,035 problems resolved, and the report called
130,694 listed climbs unbacked.) The report prints its alias coverage first and
refuses to be read as fact below 90%.

## After the import

- **Board snapshots** rebuild on their own. The 15-minute threshold scan in
  `export-board-snapshots.yml` rebuilds any layout with ≥500 changed rows, so a
  normal capture reaches the CDN within ~15 minutes plus export time and up to
  five minutes of manifest caching. A layout with **fewer than 500** changed rows
  (MoonBoard 2010 is usually one) waits for the 07:15 UTC nightly. New
  `board_climb_aliases` rows ride the catalogue artifact, which is nightly-only,
  so they lag up to 24 h. See [board-snapshots.md](board-snapshots.md).
- **Boardsesh grades need no refresh** — MoonBoard is deliberately excluded from
  the crowd-mean model (`refresh-climb-grades.ts`).
- **The sitemap climb store** refreshes on its own six-hourly scheduler job.
- **`hold_fingerprint`** is not written for merged climbs, so it stays NULL on
  every climb that pre-dates the column. `vp exec tsx
  packages/db/scripts/backfill-hold-fingerprints.ts --board moonboard` fills it in
  if you need the index.

## Related

- `docs/data/board-snapshots.md` — how catalog changes reach the mobile fleet
- `docs/data/moonboard-sync.md` — MoonBoard gym locations (a separate pipeline)
- `docs/operations/db-migrations.md` — migration numbering and the renumber bot
