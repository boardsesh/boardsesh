// @vitest-environment jsdom
//
// Posting a video that is large enough for a smaller copy first. When there is one, and what happens to the
// app meanwhile, is in smaller-copy.test.ts.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutOptions, VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';

type Cut = {
  request: VideoCutRequest;
  signal: AbortSignal;
  progress: (done: number) => void;
  done: (changes?: Partial<VideoCutResult>) => void;
  fail: (code: string) => void;
};
const { phone } = vi.hoisted(() => ({
  phone: {
    canCut: true,
    isMetered: true,
    generation: 1,
    signedOut: new Set<() => void>(),
    cuts: [] as Cut[],
    /** What the queue was given, and the way to end its own copy of it. */
    posts: [] as { uri: string; edit: unknown; clipMs: number }[],
    keep: [] as { done: (id: string) => void; fail: (why: Error) => void }[],
    released: [] as string[],
    tracked: [] as [string, { outcome: string }][],
    reported: 0,
    settled: 0,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../lib/analytics', () => ({
  // The count of confirmed posts is checked in posting.test.tsx. Here it is about the copy.
  track: (...event: [string, { outcome: string }]) => event[0] !== 'Video Post Confirmed' && phone.tracked.push(event),
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.signedOut.add(listener);
    return () => phone.signedOut.delete(listener);
  },
}));
vi.mock('../../../lib/connectivity/metered', () => ({ useIsMetered: () => phone.isMetered }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: (uri: string) => phone.released.push(uri) }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 1 } }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    post: (input: (typeof phone.posts)[number]) => {
      phone.posts.push(input);
      return new Promise((resolve, reject) => phone.keep.push({ done: resolve, fail: reject }));
    },
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => phone.canCut,
  cutVideo: (request: VideoCutRequest, { signal, onProgress }: Required<VideoCutOptions>) =>
    new Promise((resolve, reject) => {
      const uri = `copy-${phone.cuts.length + 1}.mp4`;
      phone.cuts.push({
        request,
        signal,
        progress: onProgress,
        done: (changes) => resolve({ uri, seconds: 45, width: 1080, height: 1920, bytes: 100 * MB, ...changes }),
        fail: (code) => reject(Object.assign(new Error(code), { code })),
      });
    }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../open-post-video', () => ({ dropVideoDraft: () => {} }));

import { addSticker, defaultEdit, newSticker } from '@boardsesh/video-edit';
import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import type { VideoDraft } from '../open-post-video';
import { usePosting } from '../use-posting';
import { useProblemWords } from '../use-problem-words';
import { appGoes, resetNative } from './fake-native';

const MB = 1024 * 1024;
const edit = {
  ...addSticker(defaultEdit(60_000), newSticker('1', { kind: 'flash' })),
  trim: { startMs: 15_000, endMs: 60_000 },
  coverAtMs: 40_000,
};
const settled = () => act(async () => {});

const UPRIGHT = { width: 1728, height: 3072 };
async function open(bytes = 513 * MB, lender?: VideoDraft['lender'], archive?: VideoDraft['archive'], size = UPRIGHT) {
  const draft = {
    target: { climb: { uuid: 'abc', angle: 40, isMirror: false } },
    video: { uri: 'picked.mov', seconds: 60, ...size },
    bytes,
    lender,
    archive,
  } as VideoDraft;
  const settle = async () => {
    phone.settled += 1;
    return { uuid: 'log-1', audience: 'public' as const, target: draft.target };
  };
  const view = renderHook(() =>
    usePosting('draft', draft, { boardUuid: 'board-1', begin: () => settle, letGo: () => {} }, 1),
  );
  const now = () => view.result.current;
  const post = () => act(async () => now().post(edit));
  await post();
  return { now, post, stop: () => act(async () => now().stop()), unmount: view.unmount };
}
const cut = () => phone.cuts[phone.cuts.length - 1];
const signOut = () =>
  act(async () => {
    phone.generation = 2;
    phone.signedOut.forEach((listener) => listener());
  });

beforeEach(() => {
  resetNative();
  phone.signedOut.clear();
  Object.assign(phone, {
    canCut: true,
    isMetered: true,
    generation: 1,
    cuts: [],
    posts: [],
    keep: [],
    released: [],
    tracked: [],
    reported: 0,
    settled: 0,
  });
});
afterEach(cleanup);

describe('publishing a library send', () => {
  const borrow = () => ({ owner: 'alex', current: () => true, edit, saveCrop: () => {}, onQueued: vi.fn() });

  it('queues only a cut copy, even when the original is smaller, and never takes ownership', async () => {
    const archive = borrow();
    const { unmount } = await open(5 * MB, undefined, archive);
    expect(phone.posts).toEqual([]);
    await act(async () => cut().done());
    expect(phone.posts).toMatchObject([{ uri: 'copy-1.mp4', isCut: true, expectedOwner: 'alex', clipMs: 45_000 }]);
    expect(archive.onQueued).not.toHaveBeenCalled();
    await act(async () => phone.keep[0].done('upload'));
    expect(archive.onQueued).toHaveBeenCalledWith('upload', { uuid: 'log-1', angle: 40, isMirror: false });
    unmount();
    await settled();
    expect(phone.released).toEqual(['copy-1.mp4']);
    expect(phone.tracked).toEqual([]);
  });

  const link = () => ({ isSame: vi.fn(async () => true), release: vi.fn() });

  it('cuts straight from a linked video, and closes that only once nothing reads it any more', async () => {
    const linked = link();
    const { unmount } = await open(5 * MB, undefined, { ...borrow(), linked });
    expect(cut().request.sourceUri).toBe('picked.mov');
    await act(async () => cut().done());
    unmount();
    await settled();
    expect(linked.release).not.toHaveBeenCalled();
    await act(async () => phone.keep[0].done('upload'));
    expect(linked.release).toHaveBeenCalledOnce();
    expect(phone.released).toEqual(['copy-1.mp4']);
  });

  it.each(['before the cut', 'during it', 'and the cut failed'])(
    'posts nothing when they edited it in their photos %s',
    async (when) => {
      const linked = link();
      if (when === 'before the cut') {
        linked.isSame.mockResolvedValue(false);
      }
      const { now } = await open(5 * MB, undefined, { ...borrow(), linked });
      if (when !== 'before the cut') {
        linked.isSame.mockResolvedValue(false);
        await act(async () => (when === 'during it' ? cut().done() : cut().fail('gone')));
      }
      expect(phone.cuts).toHaveLength(when === 'before the cut' ? 0 : 1);
      expect(phone.posts).toEqual([]);
      expect(phone.released).toEqual(when === 'during it' ? ['copy-1.mp4'] : []);
      expect(now()).toMatchObject({ problem: 'changed', isPosting: false });
      expect(linked.release).not.toHaveBeenCalled();
    },
  );

  it.each(['error', 'original', 'too-long'])('fails closed on an unsafe cut (%s)', async (reason) => {
    const { unmount } = await open(5 * MB, undefined, borrow());
    await act(async () => {
      if (reason === 'error') {
        cut().fail('ERR_CUT');
      } else {
        cut().done(reason === 'original' ? { uri: 'picked.mov' } : { seconds: 60 });
      }
    });
    unmount();
    await settled();
    expect(phone.released).not.toContain('picked.mov');
    expect([phone.posts, phone.tracked, phone.reported]).toEqual([[], [], 0]);
  });

  it('offers a retry for a truncated cut without asking for a shorter trim', async () => {
    const archive = borrow();
    const { now } = await open(5 * MB, undefined, archive);
    await act(async () => cut().done({ seconds: 3 }));
    expect(now()).toMatchObject({ problem: 'wrong-length', isPosting: false });
    expect([phone.posts, phone.released, phone.settled]).toEqual([[], ['copy-1.mp4'], 0]);
    expect(archive.onQueued).not.toHaveBeenCalled();
  });

  it('drops the cut if archive access is revoked mid-export', async () => {
    const archive = borrow();
    await open(5 * MB, undefined, archive);
    archive.current = () => false;
    await act(async () => cut().done());
    expect([phone.posts, phone.released]).toEqual([[], ['copy-1.mp4']]);
    expect(archive.onQueued).not.toHaveBeenCalled();
  });
});

describe('posting a large video', () => {
  it('gives the queue a smaller copy with the edit for it, and keeps the climber’s own for Instagram', async () => {
    const { now } = await open();
    expect(cut().request).toMatchObject({ sourceUri: 'picked.mov', startSeconds: 15, endSeconds: 60, muted: true });
    expect([phone.posts, now().isPosting, now().making]).toEqual([
      [],
      true,
      { percent: 0, isCropping: false, canStop: true },
    ]);
    act(() => cut().progress(0.439));
    expect(now().making?.percent).toBe(43);
    await act(async () => cut().done());
    expect(phone.posts).toEqual([
      {
        uri: 'copy-1.mp4',
        climb: { uuid: 'abc', angle: 40, isMirror: false },
        boardUuid: 'board-1',
        logUuid: 'log-1',
        isBoundToLog: false,
        edit: { ...edit, trim: { startMs: 0, endMs: 45_000 }, coverAtMs: 25_000, layers: [] },
        clipMs: 45_000,
        isCut: true,
      },
    ]);
    // The queue is still copying it, and nothing can be stopped any more.
    expect([now().making, phone.released]).toEqual([{ percent: 100, isCropping: false, canStop: false }, []]);
    await act(async () => phone.keep[0].done('one'));
    expect(phone.released).toEqual(['copy-1.mp4']);
    expect(now().sent).toMatchObject({ id: 'one', edit });
    expect(phone.tracked).toMatchObject([
      ['Video Made Smaller', { outcome: 'made', from_mb: 513, to_mb: 100, clip_seconds: 45 }],
    ]);
  });

  it.each([
    ['one of 100 MB', 100 * MB, true],
    ['a large one on a phone that can not cut', 240 * MB, false],
  ])('sends %s as it was picked', async (_what, bytes, canCut) => {
    phone.canCut = canCut;
    const { now } = await open(bytes);
    expect([phone.cuts, now().making]).toEqual([[], null]);
    expect(phone.posts).toMatchObject([{ uri: 'picked.mov', edit: { trim: edit.trim }, clipMs: 60_000, isCut: false }]);
  });

  it('makes one copy for a double tap', async () => {
    const { post } = await open();
    await post();
    expect(phone.cuts).toHaveLength(1);
    await act(async () => cut().done());
    await post();
    expect([phone.cuts.length, phone.posts.length]).toEqual([1, 1]);
  });

  it('says why when there is nothing to send, and can be asked again', async () => {
    const { now, post } = await open();
    await act(async () => cut().fail('ERR_CUT'));
    expect(now()).toMatchObject({ problem: 'not-smaller', isPosting: false, making: null });
    expect([phone.posts, phone.reported]).toEqual([[], 1]);
    await post();
    expect(now()).toMatchObject({ problem: null, isPosting: true });
    await act(async () => cut().fail('ERR_NO_SPACE'));
    expect([now().problem, phone.reported]).toEqual(['phone-full', 1]);
  });

  // iOS stops an export in the background. A message or a call over the app can come just before that.
  it.each(['background', 'inactive'] as const)('starts over when the app was %s, once it is back', async (away) => {
    const { now } = await open();
    appGoes(away);
    await act(async () => cut().fail('ERR_CUT'));
    expect([phone.cuts.length, now().isPosting, now().problem]).toEqual([1, true, null]);
    appGoes('active');
    await settled();
    expect([phone.cuts.length, now().making]).toEqual([2, { percent: 0, isCropping: false, canStop: true }]);
    await act(async () => cut().done());
    expect([phone.posts, phone.reported]).toMatchObject([[{ uri: 'copy-2.mp4' }], 0]);
  });

  it('deletes the copy when the queue does not take it', async () => {
    const { now } = await open();
    await act(async () => cut().done());
    await act(async () => phone.keep[0].fail(new PostNotQueued('phone-full')));
    expect([phone.released, now().problem, now().making]).toEqual([['copy-1.mp4'], 'phone-full', null]);
  });
});

describe('over Wi-Fi', () => {
  beforeEach(() => {
    phone.isMetered = false;
  });

  it.each([150, 250])('sends one of %i MB as it was picked, and counts no copy', async (size) => {
    const { now } = await open(size * MB);
    expect([phone.cuts, now().making, phone.tracked]).toEqual([[], null, []]);
    expect(phone.posts).toMatchObject([{ uri: 'picked.mov', edit: { trim: edit.trim }, clipMs: 60_000, isCut: false }]);
  });

  it('makes a copy of one that is too large to go up, with more room than on mobile data', async () => {
    await open(300 * MB);
    expect(cut().request).toMatchObject({ sourceUri: 'picked.mov', maxBytes: 200_000_000 });
  });

  it('makes a copy of one in 8K, which the server would refuse', async () => {
    await open(150 * MB, undefined, undefined, { width: 4320, height: 7680 });
    expect(cut().request).toMatchObject({ sourceUri: 'picked.mov', maxBytes: 200_000_000 });
    await act(async () => cut().done());
    expect(phone.posts).toMatchObject([{ uri: 'copy-1.mp4', isCut: true }]);
  });

  it.each([true, false])('says to try again when that copy fails, mobile data: %s', async (isMetered) => {
    phone.isMetered = isMetered;
    const { now } = await open(60 * MB, undefined, undefined, { width: 4320, height: 7680 });
    await act(async () => cut().fail('ERR_CUT'));
    expect([now().problem, phone.posts]).toEqual(['not-copied', []]);
    const words = renderHook(() => useProblemWords(now().problem));
    expect(words.result.current).toBe('post.failed');
  });

  it('sends the sound and the cover they chose with the picked video, for the phone cut nothing', async () => {
    await open(150 * MB);
    expect(phone.posts).toMatchObject([{ uri: 'picked.mov', isCut: false, clipMs: 60_000 }]);
    expect(phone.posts[0].edit).toMatchObject({ trim: edit.trim, muted: true, coverAtMs: 40_000 });
  });

  it('sends one in 4K as it was picked', async () => {
    await open(150 * MB, undefined, undefined, { width: 2160, height: 3840 });
    expect(phone.cuts).toEqual([]);
    expect(phone.posts).toMatchObject([{ uri: 'picked.mov', isCut: false }]);
  });

  it('goes by the connection at the tap on Post, and no later one', async () => {
    phone.isMetered = true;
    await open(150 * MB);
    phone.isMetered = false;
    await act(async () => cut().done({ bytes: 44_000_000 }));
    expect(cut().request.maxBytes).toBe(45_000_000);
    expect([phone.cuts.length, phone.posts]).toMatchObject([1, [{ uri: 'copy-1.mp4', isCut: true }]]);
  });

  it('still cuts a send from the private library', async () => {
    await open(5 * MB, undefined, { owner: 'alex', current: () => true, edit, saveCrop: vi.fn(), onQueued: vi.fn() });
    expect(cut().request.sourceUri).toBe('picked.mov');
    expect(phone.posts).toEqual([]);
  });
});

describe('Cancel, while the copy is being made', () => {
  it('leaves a shared video with its owner until a copy of it is posted', async () => {
    const onPosted = vi.fn();
    const { stop, post } = await open(513 * MB, { onPosted });
    await stop();
    // It can be finished in the moment they stop it.
    await act(async () => cut().done());
    expect(onPosted).not.toHaveBeenCalled();
    await post();
    await act(async () => cut().done());
    await act(async () => phone.keep[0].done('one'));
    expect(onPosted).toHaveBeenCalledOnce();
  });

  it('goes back to the page at once, and posts nothing', async () => {
    const { now, stop } = await open();
    await stop();
    expect(now()).toMatchObject({ isPosting: false, making: null, problem: null, sent: null });
    expect(cut().signal.aborted).toBe(true);
    await act(async () => {
      cut().progress(0.9);
      cut().fail('ERR_CANCELLED');
    });
    expect(now()).toMatchObject({ isPosting: false, making: null, problem: null, sent: null });
    expect([phone.posts, phone.reported, phone.tracked]).toMatchObject([[], 0, [[{}, { outcome: 'stopped' }]]]);
    // The picked video stays for another go.
    expect(phone.released).toEqual([]);
  });

  it('can post again right away, once the phone has put the first copy away', async () => {
    const { now, post, stop } = await open();
    await stop();
    await post();
    expect([phone.cuts.length, now().isPosting, now().making?.percent]).toEqual([1, true, 0]);
    // It was finished just before it could be stopped.
    await act(async () => phone.cuts[0].done());
    expect([phone.released, phone.posts, phone.cuts.length]).toEqual([['copy-1.mp4'], [], 2]);
    expect(now()).toMatchObject({ isPosting: true, making: { percent: 0, isCropping: false, canStop: true } });
    await act(async () => cut().done());
    expect(phone.posts).toMatchObject([{ uri: 'copy-2.mp4' }]);
  });

  it('is too late once the queue has it', async () => {
    const { now, stop } = await open();
    await act(async () => cut().done());
    await stop();
    expect([now().isPosting, phone.released]).toEqual([true, []]);
    await act(async () => phone.keep[0].done('one'));
    expect(now().sent?.id).toBe('one');
  });
});

describe('when the screen or the account goes', () => {
  it('stops the copy, and only then lets go of the picked video', async () => {
    const { unmount } = await open();
    unmount();
    await settled();
    expect([cut().signal.aborted, phone.released]).toEqual([true, []]);
    await act(async () => cut().done());
    expect([phone.released, phone.posts]).toEqual([['copy-1.mp4', 'picked.mov'], []]);
  });

  it('never posts it as somebody else', async () => {
    const { now, post } = await open();
    await signOut();
    expect(cut().signal.aborted).toBe(true);
    await act(async () => cut().done());
    expect([phone.released, phone.posts, now().problem]).toEqual([['copy-1.mp4'], [], 'signed-out']);
    await post();
    expect([phone.cuts.length, phone.posts, now().problem]).toEqual([1, [], 'signed-out']);
    expect(phone.signedOut.size).toBe(0);
  });
});
