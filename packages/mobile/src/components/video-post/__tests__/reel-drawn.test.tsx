// @vitest-environment jsdom
//
// Sharing a video with stickers, text or a layout from the editor. What draws them is in draw-clip.test.ts.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    opened: [] as { videoUri: string; stickerUri?: string }[],
    released: [] as unknown[],
    stickers: 0,
    cuts: 0,
    reported: 0,
    isPickedHere: true,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../highlight-share/render-artwork', () => ({
  renderInstagramArtwork: async () => {
    phone.stickers += 1;
    return 'sticker.png';
  },
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => (uri === 'picked.mov' && !phone.isPickedHere ? null : 100) },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (uri: string, _generation: number, handedOver: boolean) => phone.released.push([uri, handedOver]),
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => true,
  isReelVideoAvailable: async () => true,
  isBetaReelAvailable: async () => true,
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

import {
  addSticker,
  changeSticker,
  cleanEdit,
  defaultEdit,
  drawnLength,
  editOfCut,
  newSticker,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { VideoCutError } from '../../../../modules/video-cut/src';
import type { DrawClip, KeptClip } from '../use-reel-clip';
import { useReelShare } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { resetNative } from './fake-native';

const WHOLE = defaultEdit(19_000);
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

async function open(edit = WHOLE, kept: KeptClip | null = null, clipMs = 19_000) {
  const view = renderHook(() =>
    useReelShare({
      target,
      pickedUri: 'picked.mov',
      kept,
      edit,
      clipMs,
      bytes: 100,
      generation: 1,
      startsWith: 'none',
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
  Object.assign(phone, { opened: [], released: [], stickers: 0, cuts: 0, reported: 0, isPickedHere: true });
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

  it('goes without a sticker of Instagram’s own, because it has one already', async () => {
    const { now, share } = await open();
    expect(now()).toMatchObject({ choices: ['none'], choice: 'none', making: null, drawn: {} });
    await share();
    await act(async () => making[0].done());
    expect(phone.opened).toMatchObject([{ videoUri: 'drawn-1.mp4', stickerUri: undefined }]);
    expect(phone.stickers).toBe(0);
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

  it('is drawn on the queue’s copy with the trim of that copy, when the phone cleared the picked one', async () => {
    const sticker = newSticker('1', { kind: 'flash' });
    const edit = { ...addSticker(TRIMMED, sticker), muted: true, coverAtMs: 5_000 };
    const kept = { uri: 'kept.mp4', edit: editOfCut(cleanEdit(edit), 16_000), isCut: true, clipMs: 16_000 };
    const { share } = await open(edit, kept);
    await share();
    expect(making[0]).toMatchObject({ from: 'picked.mov', edit });
    cleanup();
    phone.isPickedHere = false;
    const again = await open(edit, kept);
    await again.share();
    expect(making[1].from).toBe('kept.mp4');
    expect(making[1].edit).toEqual({ ...edit, trim: { startMs: 0, endMs: 16_000 }, coverAtMs: 3_000 });
  });

  it('does not go when the board before it makes it too long, but the video without it still can', async () => {
    const long = addSticker(defaultEdit(90_000), newSticker('board', { kind: 'board' }));
    const { now, share } = await open(changeSticker(long, 'board', { show: 'before' }), null, 90_000);
    expect(now().plan.fit).toBe('too-long-with-board');
    await share();
    expect([making, phone.opened]).toEqual([[], []]);
    await act(async () => now().drawn?.sharePlain?.());
    expect([now().plan.fit, phone.opened]).toMatchObject(['ok', [{ videoUri: 'cut.mp4' }]]);
  });

  it('can not go without the board when that is what makes it long enough, and can still be tried again', async () => {
    const short = addSticker(defaultEdit(2_500), newSticker('board', { kind: 'board' }));
    const { now, share } = await open(changeSticker(short, 'board', { show: 'before' }), null, 2_500);
    expect([now().plan.fit, now().drawn]).toEqual(['ok', { sharePlain: null }]);
    await share();
    await act(async () => making[0].fail(new Error('codec')));
    expect([now().failure, now().plan.fit, now().drawn]).toEqual(['drawing', 'ok', { sharePlain: null }]);
    await share();
    await act(async () => making[1].done());
    expect([now().hasOpened, phone.opened]).toMatchObject([true, [{ videoUri: 'drawn-2.mp4' }]]);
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

  it.each([
    ['as it was picked', WHOLE, 'picked.mov', 0],
    ['with just the kept part', TRIMMED, 'cut.mp4', 1],
  ])('sends it plain %s when the climber asks for that', async (_how, edit, videoUri, cuts) => {
    const { now, share } = await open(edit);
    await share();
    await act(async () => making[0].fail(new Error('codec')));
    await act(async () => now().drawn?.sharePlain?.());
    expect(phone.opened).toMatchObject([{ videoUri, stickerUri: undefined }]);
    expect([phone.cuts, now().failure, now().drawn]).toEqual([cuts, null, undefined]);
    // From here on it is a video like any other, with Instagram's own stickers to pick from.
    expect(now()).toMatchObject({ choices: ['beta', 'text', 'none'], choice: 'none' });
  });
});
