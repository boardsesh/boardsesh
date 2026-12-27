import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => {
  let made = 0;
  return { randomUUID: () => `copy-${(made += 1)}` };
});
vi.mock('expo-file-system', async () => (await import('./fake-phone')).fileSystem);
vi.mock('@react-native-async-storage/async-storage', async () => ({
  default: (await import('./fake-phone')).asyncStorage,
}));

import {
  addComparison,
  clearComparisons,
  comparedVideosSize,
  deleteComparison,
  discardVideo,
  dropOldVideos,
  keepSharedVideo,
  KEPT_WITH_VIDEOS,
  listComparisons,
  onComparisonsChange,
  readComparison,
  sharedVideoUri,
  updateComparison,
  videoUri,
} from '../comparison-store';
import { comparison } from './comparison-fixture';
import { emptyPhone, files, phone, preferences } from './fake-phone';

const FOLDER = 'cache/compared-videos';

const PICKED = { a: 'cache/ImagePicker/IMG_1.MOV', b: 'cache/ImagePicker/download' };

/** Picks two videos and saves them as a comparison. */
async function kept(id: string, savedAt: number) {
  Object.values(PICKED).forEach((uri) => files.add(uri));
  await addComparison(comparison({ id, savedAt }), PICKED, () => true);
  const saved = await readComparison(id, 'me');
  if (!saved) {
    throw new Error('nothing saved');
  }
  return saved;
}

beforeEach(emptyPhone);

describe('comparisons on this phone', () => {
  it('takes the picked file over instead of copying it, and finds it again', async () => {
    const saved = await kept('one', 1);
    expect(saved.videos.a.file).toMatch(/^copy-\d+\.mov$/);
    expect(saved.videos.b.file).toMatch(/^copy-\d+\.mp4$/);
    expect([...files].filter((uri) => uri.includes('ImagePicker'))).toEqual([]);
    expect(videoUri(saved.videos.a)).toBe(`${FOLDER}/${saved.videos.a.file}`);
    expect(saved).toEqual({ ...comparison({ id: 'one', savedAt: 1 }), videos: saved.videos });
  });

  it('borrows a private try and only takes ownership of the hosted download', async () => {
    const original = 'archive/me/original.mov';
    const attempt = { id: 'accba869-f2ea-4b0e-b97d-f964f7ca2074', startMs: 3000 };
    files.add(original);
    files.add(PICKED.b);
    const { videos } = comparison();
    const source = comparison({ rate: 0.25, videos: { a: { ...videos.a, file: '', attempt }, b: videos.b } });
    await addComparison(source, { a: original, b: PICKED.b }, () => true);
    const saved = await readComparison('one', 'me');
    if (!saved) {
      throw new Error('Not saved');
    }
    expect(saved.videos.a).toEqual(source.videos.a);
    expect(saved.rate).toBe(0.25);
    expect([...preferences.values()].join('')).not.toContain(original);
    expect(videoUri(saved.videos.a)).toBeNull();
    expect(comparedVideosSize([saved])).toBe(1000);
    expect(files.has(original)).toBe(true);
    await deleteComparison(saved);
    expect([...files]).toEqual([original]);
  });

  it('leaves the library alone after eviction, sign-out and failed saves', async () => {
    const ids = ['accba869-f2ea-4b0e-b97d-f964f7ca2074', '31f3bb1e-01b3-4be8-9913-38037f0589cf'];
    const { videos } = comparison();
    const a = { ...videos.a, file: '', attempt: { id: ids[0], startMs: 0 } };
    const b = { ...videos.b, file: '', attempt: { id: ids[1], startMs: 0 } };
    const source = comparison({ videos: { a, b }, other: { kind: 'try' } });
    const originals = { a: 'archive/me/first.mov', b: 'archive/me/second.mov' };
    Object.values(originals).forEach((uri) => files.add(uri));
    phone.full = true;
    await expect(addComparison(source, originals, () => true)).rejects.toThrow('no space');
    phone.full = false;
    await addComparison(source, originals, () => true);
    await dropOldVideos();
    expect(comparedVideosSize([source])).toBe(0);
    clearComparisons(null);
    await vi.waitFor(() => expect(preferences.size).toBe(0));
    expect([...files]).toEqual(Object.values(originals));
  });

  it('keeps neither video when the phone has no room for the record', async () => {
    phone.full = true;
    await expect(kept('one', 1)).rejects.toThrow('no space');
    expect(files.size).toBe(0);
    expect([...preferences.keys()]).toEqual([]);
  });

  it('keeps the lined-up moves when the system reclaims the videos', async () => {
    const saved = await kept('one', 1);
    files.clear();
    expect(videoUri(saved.videos.a)).toBeNull();
    expect((await readComparison('one', 'me'))?.moves).toHaveLength(1);
  });

  it('lists the newest first and skips what it can not read', async () => {
    await kept('old', 1);
    await kept('new', 2);
    preferences.set('boardsesh_comparison:broken', '{"version":9}');
    preferences.set('boardsesh_other', '{}');
    expect((await listComparisons('me')).map(({ id }) => id)).toEqual(['new', 'old']);
  });

  it('gives up the video copies of older comparisons, and ones nobody saved', async () => {
    const all = [];
    for (let index = 0; index <= KEPT_WITH_VIDEOS; index += 1) {
      all.push(await kept(`${index}`, index));
    }
    files.add(`${FOLDER}/left-behind.mp4`);
    await dropOldVideos();
    expect(videoUri(all[0].videos.a)).toBeNull();
    all.slice(1).forEach(({ videos }) => expect(videoUri(videos.b)).not.toBeNull());
    expect(files.has(`${FOLDER}/left-behind.mp4`)).toBe(false);
    expect(await listComparisons('me')).toHaveLength(KEPT_WITH_VIDEOS + 1);
  });

  it('deletes one with its videos', async () => {
    const gone = await kept('gone', 1);
    const stays = await kept('stays', 2);
    await deleteComparison(gone);
    expect(await readComparison('gone', 'me')).toBeNull();
    expect(videoUri(gone.videos.a)).toBeNull();
    expect(videoUri(stays.videos.a)).not.toBeNull();
  });

  it("keeps one climber's comparisons from the next one on this phone", async () => {
    await kept('one', 1);
    expect(await readComparison('one', 'someone-else')).toBeNull();
    expect(await listComparisons('someone-else')).toEqual([]);
  });

  it('does not bring a comparison back that went away while it was open', async () => {
    const open = await kept('one', 1);
    await updateComparison({ ...open, mode: 'ghost' });
    expect((await readComparison('one', 'me'))?.mode).toBe('ghost');
    await deleteComparison(open);
    await updateComparison(open);
    expect([...preferences.keys()]).toEqual([]);
  });

  it('counts the room its own video copies take, without the ones the system took back', async () => {
    const mine = await kept('mine', 1);
    await kept('other', 2);
    expect(comparedVideosSize([mine])).toBe(2000);
    files.delete(`${FOLDER}/${mine.videos.a.file}`);
    expect(comparedVideosSize([mine])).toBe(1000);
    expect(comparedVideosSize([])).toBe(0);
  });

  it('gives up a picked file that is not used', () => {
    files.add('cache/ImagePicker/spare.mov');
    discardVideo('cache/ImagePicker/spare.mov');
    expect(files.size).toBe(0);
    expect(() => discardVideo('cache/ImagePicker/spare.mov')).not.toThrow();
  });

  it('tells whoever listens about every change, until they stop', async () => {
    const heard = vi.fn();
    const stop = onComparisonsChange(heard);
    const saved = await kept('one', 1);
    expect(heard).toHaveBeenCalledTimes(1);
    await updateComparison({ ...saved, mode: 'ghost' });
    await dropOldVideos();
    await deleteComparison(saved);
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
    await kept('two', 2);
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('says it kept one that is still wanted', async () => {
    Object.values(PICKED).forEach((uri) => files.add(uri));
    expect(await addComparison(comparison(), PICKED, () => true)).toBe(true);
    expect(files.size).toBe(2);
  });

  it('takes over nothing for a climber who has signed out by then', async () => {
    Object.values(PICKED).forEach((uri) => files.add(uri));
    expect(await addComparison(comparison(), PICKED, () => false)).toBe(false);
    expect([...preferences.keys()]).toEqual([]);
    // Still the picker's, so whoever picked them gives them up.
    expect([...files]).toEqual(Object.values(PICKED));
  });

  it.each([null, 'someone-else'])('brings nothing back when %s is signed in by the end of the save', async (now) => {
    let signedIn = true;
    phone.beforeWrite = async () => {
      signedIn = false;
      clearComparisons(now);
    };
    Object.values(PICKED).forEach((uri) => files.add(uri));
    expect(await addComparison(comparison(), PICKED, () => signedIn)).toBe(false);
    expect([...preferences.keys()]).toEqual([]);
    expect(files.size).toBe(0);
  });

  it('leaves nothing behind when the climber signs out', async () => {
    await kept('one', 1);
    preferences.set('boardsesh_other', '{}');
    clearComparisons(null);
    await vi.waitFor(() => expect([...preferences.keys()]).toEqual(['boardsesh_other']));
    expect(files.size).toBe(0);
  });

  it('tells whoever listens once the others are gone', async () => {
    await kept('one', 1);
    const heard = vi.fn(() => expect(preferences.size).toBe(0));
    const stop = onComparisonsChange(heard);
    clearComparisons('someone-else');
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    stop();
  });

  it('leaves a pair alone whose record is still being written', async () => {
    await kept('one', 1);
    let written = () => {};
    phone.beforeWrite = () => new Promise((resolve) => (written = resolve));
    const saving = kept('two', 2);
    await dropOldVideos();
    written();
    const { videos } = await saving;
    expect(videoUri(videos.a)).not.toBeNull();
    expect(videoUri(videos.b)).not.toBeNull();
  });
});

describe('the video that a comparison became', () => {
  /** The phone writes it somewhere else in the cache. */
  function shared(id: string, look: string) {
    files.add('cache/video-cut/made.mp4');
    return keepSharedVideo(id, look, 'cache/video-cut/made.mp4');
  }

  it('is there again while the comparison looks the same, and takes the place of an earlier one', async () => {
    const saved = await kept('one', 1);
    const first = shared('one', 'aa11');
    expect(sharedVideoUri('one', 'aa11')).toBe(first);
    expect(sharedVideoUri('one', 'bb22')).toBeNull();
    expect(sharedVideoUri('two', 'aa11')).toBeNull();
    const second = shared('one', 'bb22');
    expect(files.has(first)).toBe(false);
    expect(files.has(second)).toBe(true);
    expect(comparedVideosSize([saved])).toBe(3000);
  });

  it('goes with its comparison, and leaves those of others', async () => {
    const saved = await kept('one', 1);
    await kept('two', 2);
    const mine = shared('one', 'aa11');
    const other = shared('two', 'aa11');
    await deleteComparison(saved);
    expect(files.has(mine)).toBe(false);
    expect(files.has(other)).toBe(true);
  });

  it('stays as long as the copies of its comparison do', async () => {
    const uris = [];
    for (let index = 0; index <= KEPT_WITH_VIDEOS; index += 1) {
      await kept(`pair-${index}`, index);
      uris.push(shared(`pair-${index}`, 'aa11'));
    }
    const nobodys = shared('gone', 'aa11');
    await dropOldVideos();
    const [oldest, ...recent] = uris;
    expect(files.has(oldest)).toBe(false);
    expect(files.has(nobodys)).toBe(false);
    expect(recent.every((uri) => files.has(uri))).toBe(true);
  });

  it('goes at a sign-out, but not when its own climber stays', async () => {
    await kept('one', 1);
    const uri = shared('one', 'aa11');
    clearComparisons('me');
    const heard = vi.fn();
    const stop = onComparisonsChange(heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    expect(files.has(uri)).toBe(true);
    clearComparisons('someone-else');
    await vi.waitFor(() => expect(files.has(uri)).toBe(false));
    stop();
  });
});
