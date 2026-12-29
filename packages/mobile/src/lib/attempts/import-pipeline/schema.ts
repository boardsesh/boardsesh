/**
 * The import that is running or still needs something, for after a restart (`journal.ts`). Additive
 * to v1 too. An app from before it leaves these alone, so no CHECK: a later one can add words. `login` tells which
 * sign-in it belongs to (`login-mark.ts`). `clip` is the video once it is in the library, `asset` the phone's own id
 * of it, `cause` why it gets a copy instead of a link. Videos go by `place`, and go with their run.
 * `import_run_jobs` has the phone's names for the folders with its copies, so that what is left of them can go.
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
CREATE TABLE IF NOT EXISTS import_run_jobs (
  run TEXT NOT NULL,
  job TEXT NOT NULL,
  PRIMARY KEY(run,job)
);
CREATE TRIGGER IF NOT EXISTS forget_import_run_jobs AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_jobs WHERE run=OLD.id; END;`;
