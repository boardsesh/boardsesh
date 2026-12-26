import { readClip, validId, type Clip } from './types';
import type { Catalog, ClipRow } from './catalog';

export type Manifest = { version: 1; owner: string; clip: Clip; revision: number; digest: string };
export const manifestName = (id: string, revision: number) => id + '.' + revision + '.json';
export const movieName = (id: string) => id + '.mp4';

export function latestManifests(names: string[]) {
  const newest = new Map<string, number>();
  for (const name of names) {
    const [id, stamp] = name.split('.');
    const revision = Number(stamp);
    if (
      validId(id) &&
      Number.isSafeInteger(revision) &&
      revision > 0 &&
      revision < 8640000000000000 &&
      name === manifestName(id, revision) &&
      revision > (newest.get(id) ?? 0)
    ) {
      newest.set(id, revision);
    }
  }
  return newest;
}

export function parseManifest(text: string, owner: string, id: string, revision: number): Manifest {
  const parsed = JSON.parse(text) as Partial<Manifest>;
  const clip = readClip(parsed.clip);
  if (
    parsed.version !== 1 ||
    parsed.owner !== owner ||
    clip.id !== id ||
    parsed.revision !== revision ||
    typeof parsed.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.digest)
  ) {
    throw new Error('Invalid provider document');
  }
  return { version: 1, owner, clip, revision, digest: parsed.digest };
}

/** Adopt only a newer revision of the same immutable recording. Never overwrite an unsent edit. */
export async function restoreManifest(catalog: Catalog, manifest: Manifest) {
  const { clip, revision, digest } = manifest;
  const row = await catalog.find(clip.id);
  if (!row) {
    await catalog.db.runAsync("INSERT INTO clips(id,payload,revision,digest,synced,state) VALUES(?,?,?,?,?,'remote')", [
      clip.id,
      JSON.stringify(clip),
      revision,
      digest,
      revision,
    ]);
    return;
  }
  const local = readClip(JSON.parse(row.payload));
  if (row.digest === digest && row.payload === JSON.stringify(clip) && row.revision === revision) {
    await catalog.db.runAsync('UPDATE clips SET synced=? WHERE id=? AND revision=?', [revision, clip.id, revision]);
    return;
  }
  if (
    // The digest says it is the same recording. Its climb can change: the climber may have corrected it.
    row.digest !== digest ||
    local.bytes !== clip.bytes ||
    row.synced !== row.revision ||
    row.revision > revision
  ) {
    throw new Error('Conflicting edits');
  }
  await catalog.db.runAsync('UPDATE clips SET payload=?,revision=?,synced=? WHERE id=? AND revision=?', [
    JSON.stringify(clip),
    revision,
    revision,
    clip.id,
    row.revision,
  ]);
}

/** All of them, or whether this one is. A video on its way to the climber's photos waits for that (`films.ts`). */
export function pendingUploads(catalog: Catalog, id?: string) {
  return catalog.db.getAllAsync<ClipRow>(
    `SELECT payload,revision,state,digest,synced FROM clips
     WHERE state IN ('ready','remote') AND (synced IS NULL OR synced<>revision)
     AND NOT EXISTS (SELECT 1 FROM preferences WHERE key='exclude:'||clips.id)
     AND NOT EXISTS (SELECT 1 FROM preferences WHERE key='film:'||clips.id AND setting IN ('waiting','again'))
     ${id === undefined ? '' : 'AND id=?'} ORDER BY revision`,
    id === undefined ? [] : [id],
  );
}
