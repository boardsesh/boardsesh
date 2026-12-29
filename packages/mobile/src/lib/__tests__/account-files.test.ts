// The real clean-up on the real storage code. Only the phone under it is fake: its folders, its two
// stores and its token.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lists, account, stopNativeUploads } = vi.hoisted(() => ({
  stopNativeUploads: vi.fn(),
  lists: new Map<string, string>(),
  account: { token: async (): Promise<string | null> => null },
}));
vi.mock('expo-file-system', async () => (await import('../video-compare/__tests__/fake-phone')).fileSystem);
vi.mock('@react-native-async-storage/async-storage', async () => ({
  default: (await import('../video-compare/__tests__/fake-phone')).asyncStorage,
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => lists.get(key),
    set: (key: string, text: string) => void lists.set(key, text),
    remove: (key: string) => lists.delete(key),
    getAllKeys: () => [...lists.keys()],
  }),
}));
vi.mock('../video-post/native-uploads', () => ({
  nativeUploads: {},
  sweepNativeUploads: () => {},
  stopNativeUploads,
}));
vi.mock('../auth-store', () => ({ getAuthToken: () => account.token() }));

import { clearAccountFiles, clearVideosOfOthers } from '../account-files';
import { addComparison, listComparisons, videoUri } from '../video-compare/comparison-store';
import { comparison } from '../video-compare/__tests__/comparison-fixture';
import { emptyPhone, files, phone, preferences } from '../video-compare/__tests__/fake-phone';
import { keptVideos } from '../video-post/kept-videos';
import { postStorage } from '../video-post/post-storage';

const PHOTO = 'document/spray-wall-photos/wall.jpg';

function signIn(userId: string) {
  account.token = async () => `head.${btoa(JSON.stringify({ sub: userId }))}.sign`;
}

async function compare(owner: string, id = `pair-${owner}`) {
  const picked = { a: `cache/picker/${id}-a.mov`, b: `cache/picker/${id}-b.mov` };
  Object.values(picked).forEach((uri) => files.add(uri));
  await addComparison(comparison({ id, owner }), picked, () => true);
}

/** A video on its way to a climb. */
async function post(owner: string) {
  postStorage.write(owner, '[]');
  await keptVideos.keep('cache/picker/try.mov', owner, 'try.mov');
}

/** What this account can still watch and send. */
async function videosOf(owner: string) {
  const saved = await listComparisons(owner);
  const compared = saved.filter(({ videos }) => videoUri(videos.a) && videoUri(videos.b)).map(({ id }) => id);
  return {
    compared,
    posts: postStorage.owners().filter((each) => each === owner && keptVideos.keptSize(owner, 'try.mov')),
  };
}
const everythingOf = (owner: string) => ({ compared: [`pair-${owner}`], posts: [owner] });
const NOTHING = { compared: [], posts: [] };
const comparedFiles = () => [...files].filter((uri) => uri.startsWith('cache/compared-videos/'));

/** Lets the clean-up finish. Nothing waits for it in the app either. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(async () => {
  stopNativeUploads.mockClear();
  emptyPhone();
  lists.clear();
  account.token = async () => null;
  files.add(PHOTO);
  await compare('alex');
  await post('alex');
  expect(await videosOf('alex')).toEqual(everythingOf('alex'));
});

describe('an account that leaves', () => {
  it('takes every file with it at a sign-out', async () => {
    await compare('kim');
    clearAccountFiles();
    await settle();
    expect(files.size + preferences.size + lists.size).toBe(0);
  });

  it('keeps its own videos when only the session ran out, for when it is back', async () => {
    clearAccountFiles({ keepVideos: true });
    signIn('alex');
    await clearVideosOfOthers('alex');
    await settle();
    expect(files.has(PHOTO)).toBe(false);
    expect(await videosOf('alex')).toEqual(everythingOf('alex'));
  });
});

describe('the next account on this phone', () => {
  it('removes what the one before left when its session ran out', async () => {
    clearAccountFiles({ keepVideos: true });
    files.add('cache/compared-videos/closed-halfway.mov');
    signIn('kim');
    await clearVideosOfOthers('kim');
    await settle();
    expect(files.size + preferences.size + lists.size).toBe(0);
  });

  it('keeps its own videos, at every start', async () => {
    signIn('kim');
    await compare('kim');
    await post('kim');
    await clearVideosOfOthers('kim');
    await clearVideosOfOthers('kim');
    await settle();
    expect(await videosOf('kim')).toEqual(everythingOf('kim'));
    expect(await videosOf('alex')).toEqual(NOTHING);
    expect(comparedFiles()).toHaveLength(2);
  });

  it('removes nothing until the token is its own', async () => {
    signIn('alex');
    await clearVideosOfOthers('kim');
    account.token = async () => {
      throw new Error('locked');
    };
    await clearVideosOfOthers('kim');
    await settle();
    expect(await videosOf('alex')).toEqual(everythingOf('alex'));
  });
});

describe('a late clean-up of the account before', () => {
  it('leaves what the new account has already', async () => {
    await compare('kim');
    await post('kim');
    clearAccountFiles({ signedIn: 'kim' });
    await settle();
    expect(await videosOf('kim')).toEqual(everythingOf('kim'));
    expect(await videosOf('alex')).toEqual(NOTHING);
    expect(comparedFiles()).toHaveLength(2);
    expect(files.has(PHOTO)).toBe(false);
  });

  it('leaves a pair that the new account is saving right now', async () => {
    let written = () => {};
    phone.beforeWrite = () => new Promise((resolve) => (written = resolve));
    const saving = compare('kim');
    clearAccountFiles({ signedIn: 'kim' });
    await settle();
    written();
    await saving;
    expect((await videosOf('kim')).compared).toEqual(['pair-kim']);
    expect(comparedFiles()).toHaveLength(2);
  });

  it('leaves a pair that the new account saves in the meantime', async () => {
    let read = () => {};
    phone.beforeRead = () => new Promise((resolve) => (read = resolve));
    clearAccountFiles({ signedIn: 'kim' });
    await settle();
    await compare('kim');
    phone.beforeRead = async () => {};
    read();
    await settle();
    expect((await videosOf('kim')).compared).toEqual(['pair-kim']);
    expect(comparedFiles()).toHaveLength(2);
  });

  it('leaves a pair of the new account that a newer version of the app saved', async () => {
    const newer = JSON.stringify({ version: 2, owner: 'kim', videos: { a: { file: 'a.mov' }, b: { file: 'b.mov' } } });
    preferences.set('boardsesh_comparison:newer', newer);
    files.add('cache/compared-videos/a.mov').add('cache/compared-videos/b.mov');
    clearAccountFiles({ signedIn: 'kim' });
    await settle();
    expect([...preferences]).toEqual([['boardsesh_comparison:newer', newer]]);
    expect(comparedFiles()).toEqual(['cache/compared-videos/a.mov', 'cache/compared-videos/b.mov']);
  });
});

describe('what the native uploader still sends', () => {
  it('stops for every way an account leaves, also when its videos stay', () => {
    clearAccountFiles();
    clearAccountFiles({ keepVideos: true });
    clearAccountFiles({ signedIn: 'kim' });
    expect(stopNativeUploads.mock.calls).toEqual([[null], [null], ['kim']]);
  });

  it('stops for anybody else once an account is known to be here', async () => {
    signIn('kim');
    await clearVideosOfOthers('kim');
    expect(stopNativeUploads.mock.calls).toEqual([['kim']]);
    stopNativeUploads.mockClear();
    await clearVideosOfOthers('alex');
    expect(stopNativeUploads).not.toHaveBeenCalled();
  });
});
