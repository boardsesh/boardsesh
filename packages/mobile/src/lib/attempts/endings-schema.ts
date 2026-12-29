// The table behind `stored-endings.ts`, and what keeps it true.

import type { CatalogDb } from './catalog';

/**
 * What the check of how a video in review ends found, and whether they took its trim (null: not answered). Additive
 * to v1 of the archive, so an older app still opens it. `sourceRevision` only counts within one launch: here a reading
 * lasts for as long as its video keeps its address, version and file.
 */
const TABLE = `CREATE TABLE IF NOT EXISTS review_endings (
  id TEXT PRIMARY KEY NOT NULL,
  reading TEXT NOT NULL,
  isTrimUsed INTEGER CHECK(isTrimUsed IN (0,1))
)`;

const drop = (id: string) => `BEGIN DELETE FROM review_endings WHERE id=${id}; END`;
/** Part of the database, so they also work under an app from before them. They may only write to the table above. */
const TRIGGERS = {
  forget_ending: `AFTER DELETE ON review ${drop('OLD.id')}`,
  forget_removed_ending: `AFTER UPDATE OF state ON review WHEN NEW.state='removing' ${drop('NEW.id')}`,
  forget_linked_ending: `AFTER INSERT ON sources ${drop('NEW.id')}`,
  forget_edited_ending: `AFTER UPDATE OF link,version,copy ON sources
    WHEN OLD.link IS NOT NEW.link OR OLD.version IS NOT NEW.version OR OLD.copy IS NOT NEW.copy ${drop('NEW.id')}`,
};

/**
 * `CREATE TRIGGER IF NOT EXISTS` would keep an old body for ever. One that differs from ours is replaced, all in one
 * transaction. When they are the same nothing is written, so a full phone can still open its archive.
 */
export async function prepareEndings(db: CatalogDb): Promise<void> {
  await db.execAsync(TABLE);
  const rows = await db.getAllAsync<{ name: string; sql: string }>(
    "SELECT name,sql FROM sqlite_master WHERE type='trigger'",
    [],
  );
  const stored = new Map(rows.map(({ name, sql }) => [name, sql]));
  const changed = Object.entries(TRIGGERS)
    .map(([name, body]) => ({ name, sql: `CREATE TRIGGER ${name} ${body}` }))
    .filter(({ name, sql }) => stored.get(name) !== sql);
  if (changed.length) {
    const replaced = changed.map(({ name, sql }) => `DROP TRIGGER IF EXISTS ${name};\n${sql};`);
    await db.execAsync(`BEGIN IMMEDIATE;\n${replaced.join('\n')}\nCOMMIT;`);
  }
}

/** For a video that is another one now while its row stays as it was, which no trigger can see. */
export const forgetEnding = (db: CatalogDb, id: string) => db.runAsync('DELETE FROM review_endings WHERE id=?', [id]);
