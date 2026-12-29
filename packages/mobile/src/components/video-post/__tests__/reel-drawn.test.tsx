// @vitest-environment jsdom
//
// Sharing a video with stickers, text or a layout from the editor. What draws them is in draw-clip.test.ts.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    opened: [] as { videoUri: string }[],
    released: [] as unknown[],
    cuts: 0,
    reported: 0,
  },
}));
vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));
vi.mock('../../../../modules/video-cut/src/pair', () => ({ canSaveVideo: () => false }));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => true }));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: () => 100 },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (uri: string, _generation: number, handedOver: boolean) => phone.released.push([uri, handedOver]),
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => true,
  isReelVideoAvailable: async () => true,
  openReelVideo: async (sent: (typeof phone.opened)[number]) => {
    phone.opened.push(sent);
    return 'opened';
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  isVideoCutAvailable: () => true,
  cutVideo: async ({ startSeconds, endSeconds }: { startSeconds: number; endSeconds: number }) => {
    phone.cuts += 1;
    return { uri: 'cut.mp4', seconds: endSeconds - startSeconds };
  },
}));

import { addSticker, changeSticker, defaultEdit, drawnLength, newSticker, type VideoEdit } from '@boardsesh/video-edit';
import { VideoCutError } from '../../../../modules/video-cut/src';
import type { DrawClip } from '../use-reel-clip';
import { useReelShare } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { resetNative } from './fake-native';

const WHOLE: VideoEdit = { ...defaultEdit(19_000), muted: false };
const FLASH = addSticker(WHOLE, newSticker('1', { kind: 'flash' }));
const TRIMMED: VideoEdit = { ...WHOLE, trim: { startMs: 2_000, endMs: 18_000 } };
const target = { climb: { boardName: 'kilter', uuid: 'abc' }, sticker: {}, caption: '' } as unknown as VideoPostTarget;
/** Copies that are being made. A test finishes them by hand. */
let making: {
  from: string;
  edit: VideoEdit;
  signal: AbortSignal;
  progress: (done: number) => void;
  done: (seconds?: number) => void;
  fail: (why: Error) => void;
}[];
const draw: DrawClip = (from, edit, { signal, onProgress }) =>
  new Promise((resolve, reject) => {
    const done = (seconds = drawnLength(edit) / 1000) => resolve({ uri: `drawn-${making.length}.mp4`, seconds });
    making.push({ from, edit, signal, progress: onProgress, done, fail: reject });
  });

async function open(edit = FLASH, clipMs = 19_000) {
  const view = renderHook(() =>
    useReelShare({
      target,
      uri: 'picked.mov',
      isLent: false,
      isPosted: true,
      edit,
      clipMs,
      bytes: 100,
      generation: 1,
      draw,
      onOpened: () => {},
    }),
  );
  await act(async () => {});
  const now = () => view.result.current;
  return { now, share: () => act(async () => now().share()), unmount: view.unmount };
}

beforeEach(() => {
  resetNative();
  making = [];
  Object.assign(phone, { opened: [], released: [], cuts: 0, reported: 0 });
});
afterEach(cleanup);

describe('a video with everything drawn into it', () => {
  it('counts the board intro and releases an incomplete export before retrying', async () => {
    const board = addSticker(TRIMMED, newSticker('board', { kind: 'board' }));
    const { share, now } = await open(changeSticker(board, 'board', { show: 'before', beforeMs: 3_000 }));
    await share();
    await act(async () => making[0].done(16));
    expect([now().failure, phone.opened, phone.released]).toEqual(['drawing', [], [['drawn-1.mp4', false]]]);
    await share();
    await act(async () => making[1].done(19));
    expect(phone.opened).toMatchObject([{ videoUri: 'drawn-2.mp4' }]);
  });

  it('is the video that Instagram gets', async () => {
    const { now, share } = await open();
    expect(now()).toMatchObject({ obstacle: null, making: null });
    await share();
    await act(async () => making[0].done());
    expect(phone.opened).toMatchObject([{ videoUri: 'drawn-1.mp4' }]);
  });

  it.each([
    ['a crop', { fit: 'fill', focusX: 0.2, focusY: 0.5 }],
    ['all of it, with bars', { fit: 'fit', focusX: 0.5, focusY: 0.5 }],
  ] as const)('is made from the picked video for one with only %s', async (_what, layout) => {
    const { share } = await open({ ...TRIMMED, layout });
    await share();
    expect(making).toMatchObject([{ from: 'picked.mov', edit: { layout } }]);
    expect(phone.cuts).toBe(0);
  });

  it('counts up while it is made, and is made once', async () => {
    const { now, share } = await open();
    await share();
    expect([now().isSharing, now().making?.percent]).toEqual([true, 0]);
    act(() => making[0].progress(0.426));
    expect(now().making?.percent).toBe(42);
    await act(async () => making[0].done());
    expect([now().isSharing, now().making, now().hasOpened]).toEqual([false, null, true]);
    await share();
    expect([making.length, phone.opened.length]).toEqual([1, 2]);
  });

  it('stops with Cancel, and opens nothing after that', async () => {
    const { now, share } = await open();
    await share();
    act(() => now().making?.stop());
    expect([making[0].signal.aborted, now().isSharing, now().making]).toEqual([true, false, null]);
    // It was done just before that: its file goes, and its last word is not shown.
    await act(async () => {
      making[0].progress(0.99);
      making[0].done();
    });
    expect([phone.opened, phone.released, now().failure, now().making]).toEqual([
      [],
      [['drawn-1.mp4', false]],
      null,
      null,
    ]);
    await share();
    expect(making).toHaveLength(2);
  });

  it('does not go when the board before it makes it too long', async () => {
    const long = addSticker(defaultEdit(90_000), newSticker('board', { kind: 'board' }));
    const { now, share } = await open(changeSticker(long, 'board', { show: 'before' }), 90_000);
    expect(now().obstacle).toBe('too-long-with-board');
    await share();
    expect([making, phone.opened]).toEqual([[], []]);
  });

  it('can go when only the board before it makes it long enough', async () => {
    const short = addSticker(defaultEdit(2_500), newSticker('board', { kind: 'board' }));
    const { now, share } = await open(changeSticker(short, 'board', { show: 'before' }), 2_500);
    expect(now().obstacle).toBeNull();
    await share();
    await act(async () => making[0].done());
    expect(phone.opened).toMatchObject([{ videoUri: 'drawn-1.mp4' }]);
  });

  it('stops when the screen goes', async () => {
    const { share, unmount } = await open();
    await share();
    unmount();
    expect(making[0].signal.aborted).toBe(true);
  });
});

describe('when the stickers can not be put on', () => {
  it('says so, and never sends the video as if they were', async () => {
    const { now, share } = await open();
    await share();
    await act(async () => making[0].fail(new Error('codec')));
    expect([now().failure, now().isSharing, phone.opened, phone.reported]).toEqual(['drawing', false, [], 1]);
  });

  it('tells a full phone apart', async () => {
    const { now, share } = await open();
    await share();
    await act(async () => making[0].fail(new VideoCutError('ERR_NO_SPACE', 'full')));
    expect(now().failure).toBe('phone-full');
  });
});
