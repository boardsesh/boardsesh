import type { CatalogDb } from './catalog';
import { readVersion } from './link-version';

type Source = { libraryLink: string; version: string; revision: number };
export type SourceRow = {
  id: string;
  libraryLink?: string | null;
  link?: string | null;
  copy?: string | null;
  version?: string | null;
};

// Keep library addresses out of scan results, React keys and saved attempts.
// Rebuild from the visible inbox so only current sources survive a refresh.
const sources = new WeakMap<CatalogDb, Map<string, Source>>();
/** Of videos that left the inbox. The check of how they end can still be about to read them. */
const filedOnes = new WeakMap<CatalogDb, Map<string, Source>>();
let revision = 0;

const sourceOf = (db: CatalogDb, id: string) => sources.get(db)?.get(id) ?? filedOnes.get(db)?.get(id);

function sourcesNow(db: CatalogDb, rows: readonly SourceRow[]) {
  const current = new Map<string, Source>();
  for (const { id, libraryLink, link, copy, version } of rows) {
    if (!libraryLink || !version || link !== 'here' || copy !== null) {
      continue;
    }
    const before = sourceOf(db, id);
    if (before?.libraryLink === libraryLink && before.version === version) {
      current.set(id, before);
      continue;
    }
    // Before iOS 18 an edit to the same length can leave all the metadata unchanged.
    const media = readVersion(version);
    if (!media || (media.edited && media.editedAtMs === null)) {
      continue;
    }
    current.set(id, { libraryLink, version, revision: ++revision });
  }
  return current;
}

export function reviewSources(db: CatalogDb, rows: readonly SourceRow[]) {
  const current = sourcesNow(db, rows);
  const gone = [...(sources.get(db) ?? [])].filter(([id]) => !current.has(id));
  filedOnes.set(db, new Map([...(filedOnes.get(db) ?? []), ...gone]));
  sources.set(db, current);
  return (id: string) => current.get(id)?.revision;
}

/** The same for all the videos that left the inbox and still matter. One that is the same as before keeps its revision. */
export function filedSources(db: CatalogDb, rows: readonly SourceRow[]) {
  const current = sourcesNow(db, rows);
  filedOnes.set(db, current);
  return (id: string) => current.get(id)?.revision;
}

/**
 * These videos are others now while their rows stayed the same. The next review gives each a new revision, so nothing
 * found about the last one counts, also what is only in memory. False when no review has read any of them.
 */
export function renewSources(db: CatalogDb, ids: readonly string[]): boolean {
  ids.forEach((id) => filedOnes.get(db)?.delete(id));
  const current = sources.get(db);
  return ids.filter((id) => current?.delete(id)).length > 0;
}

/** An archive file has no source row. A Photos trim needs the exact asset and edit we scanned. */
export async function matchesTrimSource(db: CatalogDb, id: string, expected?: number) {
  const row = await db.getFirstAsync<SourceRow>(
    'SELECT id,link AS libraryLink,state AS link,version,copy FROM sources WHERE id=?',
    [id],
  );
  return isTrimSource(db, id, row, expected);
}

/** The same, for whoever already has the source row. */
export function isTrimSource(db: CatalogDb, id: string, row: SourceRow | null, expected?: number) {
  if (!row) {
    return expected === undefined;
  }
  const source = sourceOf(db, id);
  return (
    !!source &&
    source.revision === expected &&
    row.link === 'here' &&
    row.copy === null &&
    row.libraryLink === source.libraryLink &&
    row.version === source.version
  );
}
