import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { runMoonBoardCatalogImport } from '../src/moonboard-catalog/import.js';
import { resolveScriptDatabaseUrl } from './db-connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// =============================================================================
// MoonBoard catalog import (all 7 boards) — command-line entry point
// =============================================================================
// The import itself lives in src/moonboard-catalog/import.ts (what it merges,
// skips and unlists, and why); this file parses argv and maps the outcome to
// an exit code. The packaged library runs the same code.
//
// The ~390 MB of catalog files are NOT committed. Point the script at a local
// copy of the app-catalog directory:
//   DB_URL=<target> vp run '@boardsesh/db#db:import-moonboard-catalog' "/path/to/app-catalog"
// (The package-scoped task name is required — plain `vp run
// db:import-moonboard-catalog` resolves no task. DB_URL must be set inline: it
// beats the dev-db .env override and is how you target prod vs local.)
//
// Rehearse against the real target first with --dry-run: it does every write,
// then rolls each file's transaction back, so constraints are exercised for
// real and the counters are the ones a live run would print.
//
// UNATTENDED RUNS: --report-json <path> writes a machine-readable summary
// after the run — see src/moonboard-catalog/report.ts. A report is written on
// success, on a --dry-run rollback, and on every failure that happens once
// argv parsing has succeeded and the --report-json path itself checks out
// (bad catalog dir, empty catalog dir, the run lock already held, an
// unreachable database, a failure partway through a board). Exit code is 75
// (EX_TEMPFAIL) when another run already holds the lock, so a scheduler can
// tell "someone else is running this, retry later" apart from every other
// failure (exit 1).
//
// Before touching any board, the import takes a SESSION-scoped Postgres
// advisory lock (src/moonboard-catalog/run-lock.ts) so two invocations can
// never interleave their per-board transactions, and re-checks that the lock
// is still held immediately before every board's transaction. That only means
// anything because the import keeps ONE direct connection (`max: 1,
// max_lifetime: null`) for its whole lifetime. Point DB_URL at a direct
// connection string, never a transaction-pooling proxy (PgBouncer transaction
// mode, a pooled Neon/RDS-Proxy endpoint): those hand out a different backend
// connection per statement, which would make the lock and the writes it is
// meant to protect land on different connections entirely.
// =============================================================================

const DEFAULT_DIR = path.join(__dirname, '../data/moonboard/app-catalog');

// sysexits.h EX_TEMPFAIL: "temporary failure, indicating something that is not
// really an error". Used only when another run already holds the import lock,
// so a scheduler's retry loop can tell "someone else is running this right
// now, try again later" apart from every other failure (plain exit 1).
const EX_TEMPFAIL = 75;

// Flags that consume the following argv entry. Needed so the positional catalog
// directory can be told apart from a flag's value — otherwise
// `--holdsetup 21` with no directory reads "21" as the path.
const VALUE_FLAGS = new Set(['--holdsetup', '--report-json']);
const BOOLEAN_FLAGS = new Set(['--dry-run', '--help']);

export type CatalogCliArgs = {
  positional: string[];
  holdsetup?: number;
  dryRun: boolean;
  help: boolean;
  reportJsonPath?: string;
};

// Shared between the --help output and the usage line printed on a parse
// error, so the two can never drift out of sync with each other or with the
// flags actually recognised below. A scheduler that shells out `--help` and
// checks the output for `--report-json` and `--dry-run` reads this text.
export const CATALOG_USAGE_TEXT = `Usage: vp run '@boardsesh/db#db:import-moonboard-catalog' [/path/to/app-catalog] [options]

Options:
  --holdsetup <n>       Import only the file whose 'holdsetup' matches n.
  --dry-run             Attempt every write, then roll each file's transaction
                        back. Nothing is committed.
  --report-json <path>  After the run, write a machine-readable JSON report to
                        <path> (temp file + rename, so a reader never sees a
                        partial write). Written on success, on a --dry-run
                        rollback, and on every failure once this flag's own
                        value has been validated (lock held, bad catalog
                        directory, unreachable database, mid-board failure).
                        Exit code is 75 when another run already holds the
                        lock, 1 for every other failure.
  --help                Show this help text.`;

/**
 * Parse argv, rejecting anything unrecognised.
 *
 * Failing closed on an unknown flag is the whole point: a typo'd `-dry-run`
 * (one dash) or `--dryrun` would otherwise be silently ignored and the
 * rehearsal would commit to production instead.
 */
export function parseCatalogCliArgs(argv: string[]): CatalogCliArgs {
  const positional: string[] = [];
  let holdsetup: number | undefined;
  let dryRun = false;
  let help = false;
  let reportJsonPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      // `vp run '@boardsesh/db#db:import-moonboard-catalog' -- --dry-run`
      // forwards the separator verbatim, so skip it rather than rejecting it as
      // an unknown flag. Both invocation styles then work.
      continue;
    }
    if (BOOLEAN_FLAGS.has(arg)) {
      if (arg === '--dry-run') {
        dryRun = true;
      } else if (arg === '--help') {
        help = true;
      }
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[++i];
      // A missing, empty, or `-`-prefixed value is never a legitimate flag
      // value here (no holdsetup or report path starts with a dash) — it is
      // almost always the NEXT flag having been swallowed, e.g.
      // `--report-json --dry-run` silently reading "--dry-run" as the report
      // path and then running for real with no report ever written where
      // expected. Rejecting outright is what makes that fail loudly instead.
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new Error(`${arg} needs a value`);
      }
      if (arg === '--holdsetup') {
        const parsed = Number(value);
        if (!Number.isInteger(parsed)) {
          throw new Error(`${arg} needs an integer, got "${value}"`);
        }
        holdsetup = parsed;
      } else if (arg === '--report-json') {
        reportJsonPath = value;
      }
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    }
    positional.push(arg);
  }

  return { positional, holdsetup, dryRun, help, reportJsonPath };
}

async function importMoonBoardCatalog() {
  let cli: CatalogCliArgs;
  try {
    cli = parseCatalogCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`❌ ${(error as Error).message}`);
    console.error(CATALOG_USAGE_TEXT);
    process.exitCode = 1;
    return;
  }

  if (cli.help) {
    console.info(CATALOG_USAGE_TEXT);
    return;
  }

  const { outcome } = await runMoonBoardCatalogImport({
    catalogDir: cli.positional[0] ? path.resolve(process.cwd(), cli.positional[0]) : DEFAULT_DIR,
    holdsetup: cli.holdsetup,
    dryRun: cli.dryRun,
    // This entry point only runs full imports, which alias method variants.
    aliasMethodVariants: true,
    reportPath: cli.reportJsonPath ? path.resolve(process.cwd(), cli.reportJsonPath) : undefined,
    // resolveScriptDatabaseUrl, not getScriptDatabaseUrl: the latter calls
    // process.exit on a missing/refused URL, which would skip the report.
    // Passed as a function so it throws inside the run, which reports it
    // like any other pre-lock failure.
    databaseUrl: resolveScriptDatabaseUrl,
    cliWording: { reportPathName: '--report-json', usageText: CATALOG_USAGE_TEXT },
  });
  if (outcome === 'lock-busy') {
    process.exitCode = EX_TEMPFAIL;
  } else if (outcome === 'failed') {
    process.exitCode = 1;
  } else {
    process.exitCode = 0;
  }
}

// Only run when invoked as a script — the arg parser above is imported by
// import-moonboard-catalog-args.test.ts, which must not kick off an import.
const isDirectRun = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isDirectRun) {
  // runMoonBoardCatalogImport() handles every expected failure internally (it
  // always writes the report itself) — this catch is only a last-resort
  // safety net against something genuinely unexpected, so `void` above never
  // turns into an unhandled rejection.
  importMoonBoardCatalog().catch((error) => {
    console.error('❌ Unhandled error in MoonBoard catalog import:', error);
    process.exitCode = 1;
  });
}
