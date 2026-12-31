/**
 * What the run filed by itself, and all that Undo needs: the row in review it came from (`review`) and what filing
 * made of it (`payload`), which tells whether anybody changed it since. `climb` and `label` say who decided on them.
 * It goes with its run. One that was taken back keeps its row, with the time. `isDoubted`: a check of how it ends spoke
 * against the label after it was filed. `isChecked`: a check read it since, or gave up on it, so no other one has to.
 */
const FILED = `CREATE TABLE IF NOT EXISTS import_filings (
  run TEXT NOT NULL,
  id TEXT NOT NULL,
  climb TEXT NOT NULL,
  label TEXT NOT NULL,
  loggedAt INTEGER,
  filedAt INTEGER NOT NULL,
  review TEXT NOT NULL,
  payload TEXT NOT NULL,
  undoneAt INTEGER,
  isDoubted INTEGER NOT NULL DEFAULT 0,
  isChecked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(run,id)
);
CREATE TRIGGER IF NOT EXISTS forget_import_filings AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_filings WHERE run=OLD.id; END;`;

/** What the climber skipped, left out or answered in the questions of the run, as JSON (`pass-words.ts`). */
const PASS = `CREATE TABLE IF NOT EXISTS import_run_pass (run TEXT PRIMARY KEY NOT NULL, pass TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS forget_import_run_pass AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_pass WHERE run=OLD.id; END;`;

/** The phone's names for the folders with the copies of the run, so that what is left of them can go. */
const JOBS = `CREATE TABLE IF NOT EXISTS import_run_jobs (
  run TEXT NOT NULL,
  job TEXT NOT NULL,
  PRIMARY KEY(run,job)
);
CREATE TRIGGER IF NOT EXISTS forget_import_run_jobs AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_jobs WHERE run=OLD.id; END;`;

/** What was cut out of a video of the run (`run-parts.ts`). They are on its last page, and it files none of them. */
const PARTS = `CREATE TABLE IF NOT EXISTS import_run_parts (
  run TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY(run,id)
);
CREATE TRIGGER IF NOT EXISTS forget_import_run_parts AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_parts WHERE run=OLD.id; END;`;

/** The climber stopped the check of the run's videos. Only a tap on the check takes that back. */
const STOPPED = `CREATE TABLE IF NOT EXISTS import_run_stopped_checks (run TEXT PRIMARY KEY NOT NULL);
CREATE TRIGGER IF NOT EXISTS forget_import_run_stopped_check AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_stopped_checks WHERE run=OLD.id; END;`;

/**
 * The import that is running or still needs something, for after a restart (`journal.ts`). Additive
 * to v1 too. An app from before it leaves these alone, so no CHECK: a later one can add words. `login` tells which
 * sign-in it belongs to (`login-mark.ts`). `clip` is the video once it is in the library, `asset` the phone's own id
 * of it, `cause` why it gets a copy instead of a link. Videos go by `place`, and go with their run.
 */
export const IMPORT_RUNS = `CREATE TABLE IF NOT EXISTS import_runs (
  id TEXT PRIMARY KEY NOT NULL,
  login TEXT NOT NULL,
  startedAt INTEGER NOT NULL,
  phase TEXT NOT NULL,
  picked INTEGER NOT NULL,
  sessionId TEXT,
  preset TEXT
);
CREATE TABLE IF NOT EXISTS import_run_videos (
  run TEXT NOT NULL,
  place INTEGER NOT NULL,
  clip TEXT,
  asset TEXT,
  state TEXT NOT NULL,
  problem TEXT,
  cause TEXT,
  provenance TEXT,
  PRIMARY KEY(run,place)
);
CREATE TRIGGER IF NOT EXISTS forget_import_run AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_videos WHERE run=OLD.id; END;
${JOBS}
${FILED}
${PASS}
${PARTS}
${STOPPED}`;
