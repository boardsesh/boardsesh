// @vitest-environment jsdom
//
// The file that goes to Instagram when nothing has to be drawn on it: a cut, with how far it is. The rest of sharing is in reel-share.test.tsx, and stickers are in reel-drawn.test.tsx.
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
    generation: 1,
    listeners: new Set<() => void>(),
    /** The files that are there. */
    files: new Set<string>(),
    cuts: [] as Cut[],
    opened: [] as string[],
    /** Whether Instagram opens. On an iPhone the whole video goes on the clipboard first. */
    opening: null as (() => Promise<'opened' | 'unavailable'>) | null,
    released: [] as [uri: string, handedOver: boolean][],
    reported: 0,
  },
}));
vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));
vi.mock('../../../../modules/video-cut/src/pair', () => ({ canSaveVideo: () => false }));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => phone.generation === generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.listeners.add(listener);
    return () => phone.listeners.delete(listener);
  },
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => true }));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => (phone.files.has(uri) ? 100 : null) },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (uri: string, _generation: number, handedOver: boolean) => {
    phone.files.delete(uri);
    phone.released.push([uri, handedOver]);
  },
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => true,
  isReelVideoAvailable: async () => true,
  openReelVideo: async ({ videoUri }: { videoUri: string }, _signal?: AbortSignal, verify?: () => Promise<void>) => {
    await verify?.();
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

import { addSticker, defaultEdit, newSticker, type VideoEdit } from '@boardsesh/video-edit';
import type { DrawClip } from '../use-reel-clip';
import { useReelShare, type ReelShare } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { appGoes, native, resetNative } from './fake-native';

const MB = 1024 * 1024;
const WHOLE: VideoEdit = { ...defaultEdit(60_000), muted: false };
const TRIMMED: VideoEdit = { ...WHOLE, trim: { startMs: 15_000, endMs: 60_000 } };
const target = {
  climb: { boardName: 'kilter', uuid: 'abc' },
  sticker: null,
  caption: '',
} as unknown as VideoPostTarget;
async function open(edit: VideoEdit, source: Partial<Parameters<typeof useReelShare>[0]> = {}) {
  /** The row of every time it was drawn. */
  const rows: ReelShare['making'][] = [];
  const view = renderHook(() => {
    const reel = useReelShare({
      target,
      uri: 'picked.mov',
      isLent: false,
      isPosted: true,
      edit,
      clipMs: 60_000,
      bytes: 513 * MB,
      generation: 1,
      draw: () => Promise.reject(new Error('Nothing has to be drawn')),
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
  phone.generation = 1;
  const files = new Set(['picked.mov']);
  Object.assign(phone, { files, cuts: [], opened: [], released: [], reported: 0 });
  phone.opening = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a file that is too large for Instagram', () => {
  it.each([
    ['the original that went up over Wi-Fi', { isLent: false, bytes: 150 * MB }],
    ['the queue’s own 200 MB copy', { isLent: true, bytes: 200_000_000 }],
    ['one just over what a copy may weigh', { isLent: false, bytes: 45_000_001 }],
  ])('is cut to 45 MB, and never handed over itself: %s', async (_what, source) => {
    const { share } = await open(WHOLE, source);
    await share();
    expect([lastCut().request, phone.opened]).toMatchObject([{ sourceUri: 'picked.mov', maxBytes: 45_000_000 }, []]);
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual(['cut-1.mp4']);
  });

  it('goes as it is when it is small enough', async () => {
    const { share } = await open(WHOLE, { isLent: false, bytes: 45_000_000 });
    await share();
    expect([phone.cuts, phone.opened]).toEqual([[], ['picked.mov']]);
  });
});

describe('a copy that is not what they approved', () => {
  it.each([5, 45.2])(
    'discards a %s-second copy of a 45-second edit before sharing, then lets the climber retry',
    async (seconds) => {
      const { now, share } = await open(TRIMMED, { isLent: true });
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

  it('discards the Instagram copy if its source changes mid-export', async () => {
    const isSame = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { share } = await open(TRIMMED, { isLent: true, isSame });
    await share();
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([['cut-1.mp4', false]]);
  });

  it('never shares the replacement when they changed the video in their photos', async () => {
    const { share, now } = await open(TRIMMED, { isLent: true, isSame: async () => false });
    await share();
    expect([phone.cuts, phone.opened]).toEqual([[], []]);
    expect(now().failure).toBe('changed');
  });

  it('checks again after unlocking, before handing over the finished export', async () => {
    const isSame = vi.fn(async () => true);
    const { share, now } = await open(TRIMMED, { isLent: true, isPosted: false, isSame });
    await share();
    appGoes('background');
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual([]);
    isSame.mockResolvedValue(false);
    appGoes('active');
    await act(async () => {});
    expect(now().failure).toBe('changed');
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([['cut-1.mp4', false]]);
    expect(phone.reported).toBe(0);
  });

  it('refuses a cached Reel on Open again if the source can no longer be verified', async () => {
    const isSame = vi.fn(async () => true);
    const onOpened = vi.fn();
    const { share, now } = await open(TRIMMED, { isLent: true, isPosted: false, isSame, onOpened });
    await share();
    await act(async () => lastCut().done());
    isSame.mockRejectedValue(new Error('Library unavailable'));
    await share();
    expect(now().failure).toBe('changed');
    expect(onOpened).toHaveBeenCalledOnce();
    expect(phone.cuts).toHaveLength(1);
    expect(phone.opened).toEqual(['cut-1.mp4']);
    expect(phone.released).toEqual([['cut-1.mp4', true]]);
    expect(phone.reported).toBe(0);
  });
});

describe('how far the copy is', () => {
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
    const edit = isDrawn ? addSticker(TRIMMED, newSticker('1', { kind: 'flash' })) : TRIMMED;
    let opens = (_how: 'opened') => {};
    phone.opening = () => new Promise((resolve) => (opens = resolve));
    const draw: DrawClip = async (_from, _edit, { onProgress }) => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      onProgress(1);
      phone.files.add('drawn.mp4');
      return { uri: 'drawn.mp4', seconds: 45 };
    };
    const { now, share } = await open(edit, { draw });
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

describe('a copy that finishes with Boardsesh in the background', () => {
  const signOut = () => {
    phone.generation++;
    phone.listeners.forEach((listener) => listener());
  };

  it.each(['ios', 'android'] as const)('waits for the editor on %s and shares that one copy once', async (os) => {
    native.os = os;
    const onOpened = vi.fn();
    const { share, now } = await open(TRIMMED, { isLent: true, isPosted: false, onOpened });
    await share();
    appGoes('background');
    await act(async () => lastCut().done());
    appGoes('inactive');
    await act(async () => {});
    expect(phone.opened).toEqual([]);
    expect(onOpened).not.toHaveBeenCalled();
    expect(now()).toMatchObject({ isSharing: true, hasOpened: false });
    appGoes('active');
    await act(async () => {});
    appGoes('active');
    await act(async () => {});
    expect(phone.opened).toEqual(['cut-1.mp4']);
    expect(phone.cuts).toHaveLength(1);
    expect(onOpened).toHaveBeenCalledOnce();
  });

  it.each(['close', 'sign out'] as const)('discards a waiting copy when they %s', async (action) => {
    const { share, unmount } = await open(TRIMMED);
    await share();
    appGoes('background');
    await act(async () => lastCut().done());
    if (action === 'close') {
      unmount();
    } else {
      await act(async () => signOut());
      await share();
    }
    appGoes('active');
    await act(async () => {});
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([['cut-1.mp4', false]]);
    expect(phone.cuts).toHaveLength(1);
    unmount();
    expect(native.appState.size).toBe(0);
    expect(phone.listeners.size).toBe(0);
  });

  it('stops a cut on sign-out, even when the cutter returns a late file', async () => {
    const { share } = await open(TRIMMED);
    await share();
    await act(async () => signOut());
    expect(lastCut().signal.aborted).toBe(true);
    await act(async () => lastCut().done());
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([['cut-1.mp4', false]]);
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
