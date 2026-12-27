// @vitest-environment jsdom
//
// The file that goes to Instagram when nothing has to be drawn on it: the cut that went up already, or a new
// one with how far it is. The rest of sharing is in reel-share.test.tsx, and stickers are in reel-drawn.test.tsx.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutOptions, VideoCutRequest } from '../../../../modules/video-cut/src';

type Cut = {
  request: VideoCutRequest;
  signal: AbortSignal;
  progress: (done: number) => void;
  done: (seconds?: number) => void;
  fail: (code: string) => void;
};
const { phone } = vi.hoisted(() => ({
  phone: {
    /** The files that are there. */
    files: new Set<string>(),
    cuts: [] as Cut[],
    copies: [] as string[],
    canCopy: true,
    opened: [] as string[],
    /** Whether Instagram opens. On an iPhone the whole video goes on the clipboard first. */
    opening: null as (() => Promise<'opened' | 'unavailable'>) | null,
    released: [] as [uri: string, handedOver: boolean][],
    reported: 0,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../highlight-share/render-artwork', () => ({ renderInstagramArtwork: async () => 'sticker.png' }));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => (phone.files.has(uri) ? 100 : null) },
}));
vi.mock('../../../lib/temporary-share-image', () => {
  const releaseClip = (uri: string, _generation: number, handedOver: boolean) => {
    phone.files.delete(uri);
    phone.released.push([uri, handedOver]);
  };
  const copyClipForSharing = async (from: string, generation: number) => {
    phone.copies.push(from);
    if (!phone.canCopy || !phone.files.has(from)) {
      throw new Error('no copy');
    }
    const uri = `cache/copy-${phone.copies.length}.mp4`;
    phone.files.add(uri);
    return { uri, release: (handedOver: boolean) => releaseClip(uri, generation, handedOver) };
  };
  return { releaseClip, copyClipForSharing };
});
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => true,
  isReelVideoAvailable: async () => true,
  isBetaReelAvailable: async () => true,
  openReelVideo: async ({ videoUri }: { videoUri: string }) => {
    phone.opened.push(videoUri);
    return phone.opening ? phone.opening() : 'opened';
  },
}));
vi.mock('../../../../modules/video-cut/src', () => {
  class VideoCutError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    VideoCutError,
    isVideoCutAvailable: () => true,
    cutVideo: (request: VideoCutRequest, { signal, onProgress }: Required<VideoCutOptions>) =>
      new Promise((resolve, reject) => {
        const uri = `cut-${phone.cuts.length + 1}.mp4`;
        const done = (seconds = request.endSeconds - request.startSeconds) => {
          phone.files.add(uri);
          resolve({ uri, seconds });
        };
        const fail = (code: string) => reject(new VideoCutError(code));
        phone.cuts.push({ request, signal, progress: onProgress, done, fail });
      }),
  };
});

import { cleanEdit, defaultEdit, editOfCut, type VideoEdit } from '@boardsesh/video-edit';
import type { DrawClip } from '../use-reel-clip';
import { useReelShare, type ReelShare, type ReelSource } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { appGoes, resetNative } from './fake-native';

const MB = 1024 * 1024;
const WHOLE = defaultEdit(60_000);
const TRIMMED: VideoEdit = { ...WHOLE, trim: { startMs: 15_000, endMs: 60_000 } };
const target = {
  climb: { boardName: 'kilter', uuid: 'abc' },
  sticker: null,
  caption: '',
} as unknown as VideoPostTarget;
/** What the queue has of a large video: the copy that this phone made of it. */
const keptOf = (edit: VideoEdit) => {
  const { startMs, endMs } = edit.trim;
  return { uri: 'kept.mp4', edit: editOfCut(cleanEdit(edit), endMs - startMs), clipMs: endMs - startMs, isCut: true };
};

async function open(edit: VideoEdit, source: Partial<ReelSource> = {}) {
  /** The row of every time it was drawn. */
  const rows: ReelShare['making'][] = [];
  const view = renderHook(() => {
    const reel = useReelShare({
      target,
      pickedUri: 'picked.mov',
      kept: null,
      edit,
      clipMs: 60_000,
      bytes: 513 * MB,
      generation: 1,
      onOpened: () => {},
      ...source,
    });
    rows.push(reel.making);
    return reel;
  });
  await act(async () => {});
  const now = () => view.result.current;
  const share = () => act(async () => now().share());
  return { now, share, unmount: view.unmount, hasSaidAnything: () => rows.some((row) => row !== null) };
}
const lastCut = () => phone.cuts[phone.cuts.length - 1];
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  resetNative();
  const files = new Set(['picked.mov', 'kept.mp4']);
  Object.assign(phone, { files, cuts: [], copies: [], canCopy: true, opened: [], released: [], reported: 0 });
  phone.opening = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a video that this phone cut already, to post it', () => {
  it.each([5, 45.2])(
    'discards a %s-second copy of a 45-second edit before sharing, then lets the climber retry',
    async (seconds) => {
      const { now, share } = await open(TRIMMED, { privateSource: true });
      await share();
      await act(async () => lastCut().done(seconds));
      expect(now()).toMatchObject({ hasOpened: false, failure: 'clip' });
      expect(phone.opened).toEqual([]);
      expect(phone.released).toEqual([['cut-1.mp4', false]]);
      await share();
      await act(async () => lastCut().done(44.98));
      expect(phone.opened).toEqual(['cut-2.mp4']);
    },
  );

  it.each([
    ['trimmed', TRIMMED],
    ['without its sound', { ...TRIMMED, muted: true }],
    ['only too large for the clipboard', WHOLE],
  ])('goes to Instagram as it went up, and is not cut again: %s', async (_what, edit) => {
    const { now, share } = await open(edit, { kept: keptOf(edit) });
    await share();
    expect([phone.cuts, phone.copies, phone.opened]).toEqual([[], ['kept.mp4'], ['cache/copy-1.mp4']]);
    expect(now()).toMatchObject({ hasOpened: true, failure: null, isSharing: false, making: null });
  });

  it('recuts an incomplete queued export from the approved original', async () => {
    const kept = { ...keptOf(TRIMMED), edit: editOfCut(TRIMMED, 5_000), clipMs: 5_000 };
    const { share } = await open(TRIMMED, { kept, privateSource: true });
    await share();
    expect(phone.copies).toEqual([]);
    expect(lastCut().request).toMatchObject({ sourceUri: 'picked.mov', startSeconds: 15, endSeconds: 60 });
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual(['cut-1.mp4']);
  });

  it('keeps a short queued export private when the approved original changed', async () => {
    const kept = { ...keptOf(TRIMMED), edit: editOfCut(TRIMMED, 5_000), clipMs: 5_000 };
    const { share, now } = await open(TRIMMED, { kept, privateSource: true, isSame: async () => false });
    await share();
    expect(now().failure).toBe('clip');
    expect([phone.cuts, phone.copies, phone.opened, phone.released]).toEqual([[], [], [], []]);
  });

  it('checks the queued movie length even when its edit was capped at one minute', async () => {
    const kept = { ...keptOf(WHOLE), clipMs: 75_000 };
    const { share, now } = await open(WHOLE, { kept, privateSource: true, isSame: async () => false });
    await share();
    expect(now().failure).toBe('clip');
    expect([phone.cuts, phone.copies, phone.opened, phone.released]).toEqual([[], [], [], []]);
  });

  it('draws on the queued cut when another file now occupies the picked path', async () => {
    const draw = vi.fn(async () => ({ uri: 'cache/drawn.mp4', seconds: 45 }));
    const kept = keptOf(TRIMMED);
    const { share } = await open(TRIMMED, { kept, draw, privateSource: true, isSame: async () => false });
    await share();
    expect(draw).toHaveBeenCalledWith(kept.uri, expect.objectContaining({ trim: kept.edit.trim }), expect.anything());
    expect(phone.opened).toEqual(['cache/drawn.mp4']);
  });

  it('discards the Instagram copy if its source changes mid-export', async () => {
    const isSame = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { share } = await open(TRIMMED, { privateSource: true, isSame });
    await share();
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([['cut-1.mp4', false]]);
  });

  it('never shares the replacement when the approved cut is gone', async () => {
    const { share } = await open(TRIMMED, { privateSource: true, isSame: async () => false });
    await share();
    expect([phone.cuts, phone.copies, phone.opened]).toEqual([[], [], []]);
  });

  it('is a file of its own, so the queue can delete the one it has while Instagram reads', async () => {
    const { now, share, unmount } = await open(TRIMMED, { kept: keptOf(TRIMMED) });
    await share();
    phone.files.delete('kept.mp4');
    await share();
    expect([phone.opened, phone.cuts, now().failure]).toEqual([['cache/copy-1.mp4', 'cache/copy-1.mp4'], [], null]);
    unmount();
    expect(phone.released).toEqual([['cache/copy-1.mp4', true]]);
  });

  it('is not cut again from the player either, which only knows the queue’s file', async () => {
    const kept = keptOf({ ...TRIMMED, muted: true });
    // The edit still says "no sound", and there is none in the file any more.
    const { share } = await open(kept.edit, { pickedUri: '', kept, clipMs: 45_000, bytes: 124 * MB });
    await share();
    expect([phone.cuts, phone.copies, phone.opened]).toEqual([[], ['kept.mp4'], ['cache/copy-1.mp4']]);
  });

  it('is also what goes without the stickers, when those can not be put on', async () => {
    const draw = () => Promise.reject(new Error('codec'));
    const { now, share } = await open(TRIMMED, { kept: keptOf(TRIMMED), draw });
    await share();
    expect([now().failure, phone.copies]).toEqual(['drawing', []]);
    await act(async () => now().drawn?.sharePlain?.());
    expect([phone.cuts, phone.opened]).toEqual([[], ['cache/copy-1.mp4']]);
  });

  it.each([
    ['the queue has deleted it', () => phone.files.delete('kept.mp4')],
    ['it can not be copied', () => (phone.canCopy = false)],
  ])('is cut out of the picked one when %s', async (_why, happens) => {
    const { share } = await open(TRIMMED, { kept: keptOf(TRIMMED) });
    happens();
    await share();
    expect(lastCut().request).toEqual({
      sourceUri: 'picked.mov',
      startSeconds: 15,
      endSeconds: 60,
      muted: false,
      maxBytes: 45_000_000,
    });
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual(['cut-1.mp4']);
  });

  it('is cut when the queue has the video as it was picked', async () => {
    const { share } = await open(TRIMMED, { kept: { uri: 'kept.mp4', edit: TRIMMED, isCut: false, clipMs: 60_000 } });
    await share();
    expect([phone.cuts.length, phone.copies]).toEqual([1, []]);
  });
});

describe('a cut that still has to be made', () => {
  it('says how far it is once it takes longer than a moment', async () => {
    const { now, share } = await open(TRIMMED);
    await share();
    act(() => lastCut().progress(0.021));
    await wait(999);
    expect([now().isSharing, now().making]).toEqual([true, null]);
    await wait(1);
    expect(now().making?.percent).toBe(2);
    act(() => lastCut().progress(0.439));
    expect(now().making?.percent).toBe(43);
    await act(async () => lastCut().done());
    expect(now()).toMatchObject({ making: null, isSharing: false, hasOpened: true });
  });

  it('never shows a row for one that is ready in a moment', async () => {
    const { share, hasSaidAnything } = await open(TRIMMED);
    await share();
    act(() => lastCut().progress(0.8));
    await wait(900);
    await act(async () => lastCut().done());
    await wait(5_000);
    expect([phone.opened, hasSaidAnything()]).toEqual([['cut-1.mp4'], false]);
  });

  it('gives the page back with Cancel, and leaves nothing behind', async () => {
    const { now, share } = await open(TRIMMED);
    await share();
    await wait(1_000);
    act(() => now().making?.stop());
    expect(now()).toMatchObject({ making: null, isSharing: false, failure: null, hasOpened: false });
    expect(lastCut().signal.aborted).toBe(true);
    // It was finished just before that.
    await act(async () => {
      lastCut().progress(0.99);
      lastCut().done();
    });
    await wait(5_000);
    expect([phone.opened, phone.released, now().making]).toEqual([[], [['cut-1.mp4', false]], null]);
    await share();
    expect([phone.cuts.length, now().isSharing]).toEqual([2, true]);
  });
});

describe('Cancel, while Instagram is being opened with a copy', () => {
  it.each([
    ['of only the kept part', false],
    ['with stickers', true],
  ])('is gone, because it would stop nothing: one %s', async (_what, isDrawn) => {
    let opens = (_how: 'opened') => {};
    phone.opening = () => new Promise((resolve) => (opens = resolve));
    const draw: DrawClip = async (_from, _edit, { onProgress }) => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      onProgress(1);
      phone.files.add('drawn.mp4');
      return { uri: 'drawn.mp4', seconds: 45 };
    };
    const { now, share } = await open(TRIMMED, isDrawn ? { draw } : {});
    await share();
    await wait(1_000);
    expect(now().making).not.toBeNull();
    await act(async () => (isDrawn ? vi.advanceTimersByTime(1_000) : lastCut().done()));
    expect(phone.opened).toEqual([isDrawn ? 'drawn.mp4' : 'cut-1.mp4']);
    expect(now()).toMatchObject({ making: null, isSharing: true, hasOpened: false });
    await act(async () => opens('opened'));
    expect(now()).toMatchObject({ making: null, isSharing: false, hasOpened: true });
  });
});

describe('going without the stickers, when those can not be put on', () => {
  async function openWithout() {
    const draw = vi.fn<DrawClip>(() => Promise.reject(new Error('codec')));
    const { now, share } = await open(TRIMMED, { draw });
    await share();
    await act(async () => now().drawn?.sharePlain?.());
    await wait(1_000);
    expect([draw.mock.calls.length, phone.cuts.length, now().drawn]).toEqual([1, 1, undefined]);
    return { now, share, draw };
  }

  it('is off again after Cancel: the next one has them, and both can still be picked', async () => {
    const { now, share, draw } = await openWithout();
    act(() => now().making?.stop());
    expect(now()).toMatchObject({ drawn: {}, failure: 'drawing', choices: ['none'], making: null, isSharing: false });
    await share();
    expect([draw.mock.calls.length, phone.cuts.length, phone.opened]).toEqual([2, 1, []]);
  });

  it.each([
    ['clip', () => lastCut().fail('ERR_CUT')],
    ['phone-full', () => lastCut().fail('ERR_NO_SPACE')],
    ['instagram', () => lastCut().done()],
  ])('is off again when that does not work either: %s', async (failure, ends) => {
    phone.opening = async () => 'unavailable';
    const { now, share, draw } = await openWithout();
    await act(async () => ends());
    expect(now()).toMatchObject({ drawn: {}, failure, making: null, isSharing: false, hasOpened: false });
    await share();
    expect([draw.mock.calls.length, phone.cuts.length]).toEqual([2, 1]);
  });

  it('stays that way once Instagram has opened, also after a Cancel later on', async () => {
    const { now, share, draw } = await openWithout();
    await act(async () => lastCut().done());
    expect([phone.opened, now().drawn]).toEqual([['cut-1.mp4'], undefined]);
    // The phone cleared its cache while they were there.
    phone.files.delete('cut-1.mp4');
    await share();
    await wait(1_000);
    act(() => now().making?.stop());
    expect([now().drawn, now().failure, draw.mock.calls.length, phone.cuts.length]).toEqual([undefined, null, 1, 2]);
  });
});

describe('a climber who answers a message meanwhile', () => {
  it('gets the video when they are back: the phone stopped it, and it starts over', async () => {
    const { now, share } = await open(TRIMMED);
    await share();
    await wait(1_000);
    act(() => lastCut().progress(0.8));
    appGoes('background');
    await act(async () => lastCut().fail('ERR_CUT'));
    // It would only be stopped again.
    expect([phone.cuts.length, now().isSharing, now().failure]).toEqual([1, true, null]);
    appGoes('active');
    await act(async () => {});
    expect([phone.cuts.length, now().making?.percent]).toEqual([2, 0]);
    await act(async () => lastCut().done());
    expect([phone.opened, now().failure, phone.reported]).toEqual([['cut-2.mp4'], null, 0]);
  });

  it('can stop it from there on, without another go', async () => {
    const { now, share } = await open(TRIMMED);
    await share();
    await wait(1_000);
    appGoes('inactive');
    await act(async () => lastCut().fail('ERR_CUT'));
    act(() => now().making?.stop());
    appGoes('active');
    await act(async () => {});
    expect([phone.cuts.length, phone.opened, phone.reported]).toEqual([1, [], 0]);
    expect(now()).toMatchObject({ making: null, isSharing: false, failure: null });
  });

  it('is told that it did not work when it fails with the app open', async () => {
    const { now, share } = await open(TRIMMED);
    await share();
    await act(async () => lastCut().fail('ERR_CUT'));
    expect([phone.cuts.length, now().failure, phone.reported]).toEqual([1, 'clip', 1]);
  });
});
