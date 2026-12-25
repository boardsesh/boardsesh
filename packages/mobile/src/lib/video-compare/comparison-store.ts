// Comparisons live on this phone and nowhere else: the record in AsyncStorage,
// the two videos in a folder of their own under the cache. The system may empty
// that folder when space runs out. The record survives that, so the climber
// picks the video again and keeps the moves they lined up.

import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { SIDES, type Side } from '@boardsesh/video-compare';
import {
  getPreference,
  listPreferenceKeys,
  removePreference,
  removePreferencesMatching,
  setPreference,
} from '../preference-store';
import type { ComparedVideo, Comparison } from './comparison';
import { ownerAndFiles, parseComparison } from './parse-comparison';

const KEY_PREFIX = 'boardsesh_comparison:';
const FOLDER = 'compared-videos';
/** Phone videos are large. Older comparisons keep their moves and give up their copies. */
export const KEPT_WITH_VIDEOS = 5;

const listeners = new Set<() => void>();
const tellEveryone = () => listeners.forEach((listener) => listener());

/** Hears about every comparison that is added, changed or removed. Returns the way to stop. */
export function onComparisonsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isComparisonKey = (key: string) => key.startsWith(KEY_PREFIX);
const folder = () => new Directory(Paths.cache, FOLDER);

function removeQuietly(file: File) {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Still in the cache folder, so the system can reclaim it.
  }
}

/** Copies whose record is still being written. Nothing names them until it is. */
const arriving = new Set<string>();

/**
 * The video copies that can go if no record names them. Ask before reading the records: a pair that
 * is saved in the meantime is not in here, so it can't be taken for one that nobody wants.
 */
function settledVideos(): File[] {
  const directory = folder();
  const entries = directory.exists ? directory.list() : [];
  return entries.flatMap((entry) => (entry instanceof File && !arriving.has(entry.name) ? [entry] : []));
}

function removeAllBut(videos: readonly File[], names: readonly string[]) {
  const wanted = new Set(names);
  videos.filter(({ name }) => !wanted.has(name)).forEach(removeQuietly);
}

/** Takes a picked video over from the picker's cache. */
function keepVideo(uri: string): File {
  const directory = folder();
  directory.create({ intermediates: true, idempotent: true });
  const extension = /\.([a-z\d]+)$/i.exec(uri)?.[1]?.toLowerCase() ?? 'mp4';
  const kept = new File(directory, `${randomUUID()}.${extension}`);
  // Same volume, so this is a rename and not a second copy of a large file.
  new File(uri).moveSync(kept);
  return kept;
}

/** Gives up a picked video that will not be compared. */
export function discardVideo(uri: string): void {
  removeQuietly(new File(uri));
}

/** Where a saved video is now, or null once the system has reclaimed it. */
export function videoUri({ file, attempt }: Pick<ComparedVideo, 'file' | 'attempt'>): string | null {
  // Only the authenticated archive can resolve borrowed videos.
  if (attempt || !file) {
    return null;
  }
  const stored = new File(folder(), file);
  return stored.exists ? stored.uri : null;
}

export async function readComparison(id: string, owner: string): Promise<Comparison | null> {
  const saved = parseComparison(await getPreference<unknown>(`${KEY_PREFIX}${id}`));
  return saved?.owner === owner ? saved : null;
}

/** Everyone's, newest first. */
async function allComparisons(): Promise<Comparison[]> {
  const keys = await listPreferenceKeys(isComparisonKey);
  const saved = await Promise.all(keys.map(async (key) => parseComparison(await getPreference<unknown>(key))));
  return saved.filter((each) => each !== null).sort((left, right) => right.savedAt - left.savedAt);
}

/** Newest first. */
export async function listComparisons(owner: string): Promise<Comparison[]> {
  return (await allComparisons()).filter((saved) => saved.owner === owner);
}

export async function saveComparison(comparison: Comparison): Promise<void> {
  await setPreference(`${KEY_PREFIX}${comparison.id}`, comparison);
  tellEveryone();
}

/**
 * Saves a new comparison and takes over its two picked videos. All of it, or nothing. A sign-out clears
 * this phone without waiting for anybody, so `stillWanted` is asked before the save and again after it:
 * nothing may come back then. Resolves whether it was kept.
 */
export async function addComparison(
  { videos, ...comparison }: Comparison,
  uris: Record<Side, string>,
  stillWanted: () => boolean,
): Promise<boolean> {
  if (!stillWanted()) {
    return false;
  }
  const kept: File[] = [];
  const take = (side: Side): ComparedVideo => {
    if (videos[side].attempt) {
      return videos[side];
    }
    const file = keepVideo(uris[side]);
    kept.push(file);
    arriving.add(file.name);
    return { ...videos[side], file: file.name };
  };
  try {
    const saved = { ...comparison, videos: { a: take('a'), b: take('b') } };
    await saveComparison(saved);
    if (stillWanted()) {
      return true;
    }
    await deleteComparison(saved);
    return false;
  } catch (error) {
    // Nothing names them, and a phone without room for the record needs theirs back.
    kept.forEach(removeQuietly);
    throw error;
  } finally {
    kept.forEach(({ name }) => arriving.delete(name));
  }
}

/** Saves a change, unless the comparison was deleted or signed out of in the meantime. */
export async function updateComparison(comparison: Comparison): Promise<void> {
  if (await readComparison(comparison.id, comparison.owner)) {
    await saveComparison(comparison);
  }
}

function cachedNames(videos: Comparison['videos']): string[] {
  return SIDES.flatMap((side) => (videos[side].attempt ? [] : [videos[side].file]));
}

export async function deleteComparison({ id, videos }: Comparison): Promise<void> {
  await removePreference(`${KEY_PREFIX}${id}`);
  cachedNames(videos).forEach((name) => removeQuietly(new File(folder(), name)));
  tellEveryone();
}

/** How much room these comparisons' video copies take up, in bytes. */
export function comparedVideosSize(comparisons: readonly Comparison[]): number {
  const files = comparisons.flatMap(({ videos }) => cachedNames(videos).map((name) => new File(folder(), name)));
  return files.reduce((bytes, file) => bytes + (file.exists ? file.size : 0), 0);
}

/** Deletes video copies nobody's recent comparison uses, including ones left by an app that was closed mid-pick. */
export async function dropOldVideos(): Promise<void> {
  const copies = settledVideos();
  if (copies.length === 0) {
    return;
  }
  const recent = (await allComparisons())
    .map(({ videos }) => cachedNames(videos))
    .filter((names) => names.length > 0)
    .slice(0, KEPT_WITH_VIDEOS);
  removeAllBut(copies, recent.flat());
  tellEveryone();
}

async function clearEveryones(): Promise<void> {
  try {
    const directory = folder();
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    // The records below go either way, so nothing names the files any more.
  }
  await removePreferencesMatching(isComparisonKey);
}

async function clearAllBut(keep: string): Promise<void> {
  const copies = settledVideos();
  const keys = await listPreferenceKeys(isComparisonKey);
  const records = await Promise.all(
    keys.map(async (key) => ({ key, ...ownerAndFiles(await getPreference<unknown>(key)) })),
  );
  const own = records.filter(({ owner }) => owner === keep);
  const others = new Set(records.filter(({ owner }) => owner !== keep).map(({ key }) => key));
  // The records go last: closed in between, the next check finds them and clears up the rest.
  removeAllBut(
    copies,
    own.flatMap(({ files }) => files),
  );
  await removePreferencesMatching((key) => others.has(key));
}

/**
 * Takes comparisons and their videos off this phone. `keep` is the account that is signed in by now,
 * if any: its own have nothing to do with the one that left.
 */
export function clearComparisons(keep: string | null): void {
  (keep === null ? clearEveryones() : clearAllBut(keep)).catch(() => {}).finally(tellEveryone);
}
