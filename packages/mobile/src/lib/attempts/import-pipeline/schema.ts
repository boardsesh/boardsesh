/**
 * What the run filed by itself, and all that Undo needs: the row in review it came from (`review`) and what filing
 * made of it (`payload`), which tells whether anybody changed it since. `climb` and `label` say who decided on them.
 * It goes with its run. One that was taken back keeps its row, with the time.
 */
const FILED = `CREATE TABLE IF NOT EXISTS import_run_filed (
  run TEXT NOT NULL,
  id TEXT NOT NULL,
  climb TEXT NOT NULL,
  label TEXT NOT NULL,
  loggedAt INTEGER,
  filedAt INTEGER NOT NULL,
  review TEXT NOT NULL,
  payload TEXT NOT NULL,
  undoneAt INTEGER,
  PRIMARY KEY(run,id)
);
CREATE TRIGGER IF NOT EXISTS forget_import_run_filed AFTER DELETE ON import_runs
  BEGIN DELETE FROM import_run_filed WHERE run=OLD.id; END;`;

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
${FILED}`;
