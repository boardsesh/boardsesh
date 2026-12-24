import { beforeEach, describe, expect, it, vi } from 'vitest';

const { files, preferences, phone } = vi.hoisted(() => ({
  files: new Set<string>(),
  preferences: new Map<string, string>(),
  phone: { full: false, whileSaving: null as (() => void) | null },
}));

vi.mock('expo-crypto', () => {
  let made = 0;
  return { randomUUID: () => `copy-${(made += 1)}` };
});
vi.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return 1000;
    }
    delete() {
      files.delete(this.uri);
    }
    moveSync(target: File) {
      files.delete(this.uri);
      files.add(target.uri);
    }
  }
  class Directory {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    private get inside() {
      return [...files].filter((uri) => uri.startsWith(`${this.uri}/`));
    }
    get exists() {
      return this.inside.length > 0;
    }
    create() {}
    delete() {
      this.inside.forEach((uri) => files.delete(uri));
    }
    list() {
      return this.inside.map((uri) => new File(uri));
    }
  }
  return { File, Directory, Paths: { cache: { uri: 'cache' } } };
});
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => preferences.get(key) ?? null,
    setItem: async (key: string, text: string) => {
      if (phone.full) {
        throw new Error('no space');
      }
      phone.whileSaving?.();
      preferences.set(key, text);
    },
    removeItem: async (key: string) => void preferences.delete(key),
    getAllKeys: async () => [...preferences.keys()],
    multiRemove: async (keys: string[]) => keys.forEach((key) => preferences.delete(key)),
    removeMany: async (keys: string[]) => keys.forEach((key) => preferences.delete(key)),
  },
}));

import {
  addComparison,
  clearComparisons,
  comparedVideosSize,
  deleteComparison,
  discardVideo,
  dropOldVideos,
  KEPT_WITH_VIDEOS,
  listComparisons,
  onComparisonsChange,
  readComparison,
  updateComparison,
  videoUri,
} from '../comparison-store';
import { comparison } from './comparison-fixture';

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

beforeEach(() => {
  files.clear();
  preferences.clear();
  phone.full = false;
  phone.whileSaving = null;
});

describe('comparisons on this phone', () => {
  it('takes the picked file over instead of copying it, and finds it again', async () => {
    const saved = await kept('one', 1);
    expect(saved.videos.a.file).toMatch(/^copy-\d+\.mov$/);
    expect(saved.videos.b.file).toMatch(/^copy-\d+\.mp4$/);
    expect([...files].filter((uri) => uri.includes('ImagePicker'))).toEqual([]);
    expect(videoUri(saved.videos.a)).toBe(`${FOLDER}/${saved.videos.a.file}`);
    expect(saved).toEqual({ ...comparison({ id: 'one', savedAt: 1 }), videos: saved.videos });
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

  it('brings nothing back when the climber signs out during the save', async () => {
    let signedIn = true;
    phone.whileSaving = () => {
      signedIn = false;
      clearComparisons();
    };
    Object.values(PICKED).forEach((uri) => files.add(uri));
    expect(await addComparison(comparison(), PICKED, () => signedIn)).toBe(false);
    expect([...preferences.keys()]).toEqual([]);
    expect(files.size).toBe(0);
  });

  it('leaves nothing behind when the climber signs out', async () => {
    await kept('one', 1);
    preferences.set('boardsesh_other', '{}');
    clearComparisons();
    await vi.waitFor(() => expect([...preferences.keys()]).toEqual(['boardsesh_other']));
    expect(files.size).toBe(0);
  });
});
