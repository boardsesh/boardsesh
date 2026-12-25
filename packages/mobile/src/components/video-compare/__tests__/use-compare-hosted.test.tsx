// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoFile } from '../../../lib/climb-videos/video-file';
import type { Comparison } from '../../../lib/video-compare/comparison';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
type Pick = Asset | null | Error;
type Uris = { a: string; b: string };
const { phone } = vi.hoisted(() => ({
  phone: {
    account: 1,
    /** What each visit to the picker comes back with. */
    picks: [] as (Pick | Promise<Pick>)[],
    visits: 0,
    /** What each download comes back with. Nothing left means the file. */
    downloads: [] as (Error | Promise<void>)[],
    fetched: 0,
    released: [] as boolean[],
    /** What the climber answers to each dialog. Nothing left means no. */
    answers: [] as boolean[],
    asked: [] as string[],
    known: [] as Comparison[],
    saved: [] as [comparison: Comparison, uris: Uris][],
    /** How many times there is no room to keep a pair. */
    full: 0,
    /** What happens while the pair is being saved. */
    whileSaving: () => {},
    discarded: [] as string[],
    tracked: [] as unknown[],
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: () => {} }) }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties: unknown) => phone.tracked.push([name, properties]),
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
}));
vi.mock('../../../lib/clock', () => ({ nowMs: () => 5000 }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {}, reportHandledError: () => {} }));
vi.mock('../../../lib/climb-videos/video-file', () => ({
  VideoFileError: class VideoFileError extends Error {},
  fetchVideoFile: async (id: string): Promise<VideoFile> => {
    phone.fetched += 1;
    const answer = await phone.downloads.shift();
    if (answer instanceof Error) {
      throw answer;
    }
    return { uri: `${id}.mp4`, bytes: 40_000_000, release: (handedOver) => phone.released.push(handedOver) };
  },
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  addComparison: async (comparison: Comparison, uris: Uris, stillWanted: () => boolean) => {
    if (phone.full > 0) {
      phone.full -= 1;
      throw new Error('no space');
    }
    phone.whileSaving();
    if (stillWanted()) {
      phone.saved.push([comparison, uris]);
    }
    return stillWanted();
  },
  discardVideo: (uri: string) => phone.discarded.push(uri),
  dropOldVideos: async () => {},
  listComparisons: async () => phone.known,
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async ({ title }: { title: string }) => {
    phone.asked.push(title);
    return phone.answers.shift() ?? false;
  };
  return { useConfirm: () => confirm, useChoose: () => confirm };
});
vi.mock('../pick-videos', () => ({
  pickVideos: async () => {
    phone.visits += 1;
    const asset = await phone.picks.shift();
    if (asset instanceof Error) {
      throw asset;
    }
    return asset ? [asset] : [];
  },
}));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { useCompareHosted } from '../use-compare-hosted';

const try1: Asset = { uri: 'mine.mov', duration: 12_000, width: 1080, height: 1920, fileSize: 40_000_000 };
const { climb } = comparison();
const other = { kind: 'climber', name: 'Sam', reel: null, video: 'theirs' } as const;
const hosted = { id: 'theirs', climb, seconds: 20, width: 1080, height: 1920, other };

function later<Answer>() {
  let answer = (_with: Answer) => {};
  const promise = new Promise<Answer>((resolve) => (answer = resolve));
  return { promise, answer: (value: Answer) => act(async () => answer(value)) };
}
function start(owner: string | undefined = 'me') {
  const onReady = vi.fn<(id: string, lineUp: boolean) => void>();
  const hook = renderHook(() => useCompareHosted(owner, 1, 'reel', onReady));
  const compare = () => act(async () => hook.result.current.start(hosted));
  return { ...hook, onReady, compare };
}

beforeEach(() => {
  Object.assign(phone, {
    account: 1,
    picks: [try1],
    visits: 0,
    downloads: [],
    fetched: 0,
    released: [],
    answers: [],
    asked: [],
    known: [],
    saved: [],
    full: 0,
    whileSaving: () => {},
    discarded: [],
    tracked: [],
  });
});
afterEach(cleanup);

describe('comparing a video that was posted here with a try of your own', () => {
  it('borrows an archive try without picking, moving or discarding it on failed saves or retries', async () => {
    const borrowed = {
      uri: '',
      width: 1080,
      height: 1920,
      seconds: 12,
      bytes: 40000000,
      attempt: { id: 'first', startMs: 1500 },
    };
    phone.full = 1;
    phone.answers = [true];
    const { result, onReady } = start();
    await act(async () => result.current.start({ ...hosted, borrowed }));
    expect(phone.saved[0][0].videos.a.attempt).toEqual(borrowed.attempt);
    expect([phone.visits, phone.fetched, phone.discarded, phone.tracked]).toEqual([0, 2, [], []]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('downloads it while they pick, and opens the two with their own on side a', async () => {
    const download = later<void>();
    phone.downloads = [download.promise];
    const { compare, result, onReady } = start();
    await compare();
    expect([phone.visits, phone.fetched, result.current.isGetting]).toEqual([1, 1, true]);
    await download.answer();
    const [[saved, uris]] = phone.saved;
    expect(uris).toEqual({ a: 'mine.mov', b: 'theirs.mp4' });
    expect(saved).toMatchObject({ owner: 'me', other, climb, videos: { a: { seconds: 12 }, b: { seconds: 20 } } });
    expect(onReady.mock.calls).toEqual([['new', true]]);
    expect(phone.tracked).toMatchObject([['Compare Opened', { surface: 'reel', source: 'new', against: 'climber' }]]);
    // Compare moved both files into its own folder. Letting go of what was the download is harmless.
    expect([phone.discarded, phone.released, result.current.isGetting]).toEqual([[], [false], false]);
  });

  it('goes straight to the videos when the moves of the same two were lined up before', async () => {
    const { videos } = comparison();
    phone.known = [comparison({ other, videos: { a: { ...videos.a, seconds: 12 }, b: { ...videos.b, seconds: 20 } } })];
    const { compare, onReady } = start();
    await compare();
    expect(onReady.mock.calls).toEqual([['one', false]]);
    expect(phone.tracked).toMatchObject([['Compare Opened', { source: 'restored' }]]);
  });

  it('stops the download when they go back from the picker', async () => {
    phone.downloads = [later<void>().promise];
    phone.picks = [null];
    const { compare, result, onReady } = start();
    await compare();
    expect([result.current.isGetting, phone.asked, phone.saved]).toEqual([false, [], []]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('keeps neither file when they stop the download', async () => {
    const download = later<void>();
    phone.downloads = [download.promise];
    const { compare, result, onReady } = start();
    await compare();
    act(() => result.current.cancel());
    await download.answer();
    expect([phone.discarded, phone.released, phone.saved]).toEqual([['mine.mov'], [false], []]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('asks about a failed download only once the picker is gone, and keeps what they picked', async () => {
    const picker = later<Pick>();
    phone.picks = [picker.promise];
    phone.downloads = [new Error('no signal')];
    phone.answers = [true];
    const { compare, onReady } = start();
    await compare();
    expect(phone.asked).toEqual([]);
    await picker.answer(try1);
    expect([phone.asked.length, phone.fetched, phone.visits]).toEqual([1, 2, 1]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('starts over with both when there was no room for them', async () => {
    phone.full = 1;
    phone.picks = [try1, { ...try1, uri: 'again.mov' }];
    phone.answers = [true];
    const { compare, onReady } = start();
    await compare();
    expect([phone.fetched, phone.visits, phone.discarded]).toEqual([2, 2, ['mine.mov']]);
    expect(phone.saved.map(([, uris]) => uris)).toEqual([{ a: 'again.mov', b: 'theirs.mp4' }]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('asks for another when their own can not be read, and to try again when the picker fails', async () => {
    phone.picks = [{ ...try1, uri: 'broken.mov', duration: null }, new Error('no access'), try1];
    phone.answers = [true, true];
    const { compare, onReady } = start();
    await compare();
    expect(phone.asked).toHaveLength(2);
    expect(phone.discarded).toEqual(['broken.mov']);
    expect(phone.tracked).toMatchObject([
      ['Compare Pick Failed', { reason: 'unreadable' }],
      ['Compare Pick Failed', { reason: 'error' }],
      ['Compare Opened', {}],
    ]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('saves nothing for whoever signs in meanwhile', async () => {
    const download = later<void>();
    phone.downloads = [download.promise];
    const { compare, onReady } = start();
    await compare();
    phone.account = 2;
    await download.answer();
    expect([phone.saved, phone.discarded, phone.released]).toEqual([[], ['mine.mov'], [false]]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it.each<[string, (hook: ReturnType<typeof start>) => void]>([
    ['somebody else signs in', () => (phone.account = 2)],
    ['they stop it', ({ result }) => result.current.cancel()],
    ['they close the player', ({ unmount }) => unmount()],
  ])('keeps and opens nothing when %s while the two are being saved', async (_, happens) => {
    const hook = start();
    phone.whileSaving = () => happens(hook);
    const { compare, onReady } = hook;
    await compare();
    expect([phone.saved, phone.discarded, phone.released]).toEqual([[], ['mine.mov'], [false]]);
    expect([phone.asked, phone.tracked]).toEqual([[], []]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('runs once at a time, and never without an account', async () => {
    phone.downloads = [later<void>().promise];
    const { compare } = start();
    await compare();
    await compare();
    const signedOut = renderHook(() => useCompareHosted(undefined, 1, 'reel', () => {}));
    await act(async () => signedOut.result.current.start(hosted));
    expect([phone.visits, phone.fetched]).toEqual([1, 1]);
  });
});
