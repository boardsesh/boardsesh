// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editOfCut, type VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutRequest } from '../../../../modules/video-cut/src';

const { phone } = vi.hoisted(() => ({
  phone: {
    // What this binary has, and whether Instagram is there.
    hasModule: true,
    hasInstagram: true,
    opensAlone: true,
    opensWithCaption: true,
    canCut: true,
    // What happens on the way.
    drawn: [] as { style: string; signal: AbortSignal }[],
    drawing: null as (() => Promise<string>) | null,
    cuts: [] as unknown[],
    cutting: null as (() => Promise<{ uri: string }>) | null,
    copies: [] as string[],
    sizes: {} as Record<string, number>,
    opened: [] as unknown[],
    outcome: 'opened' as 'opened' | 'unavailable' | Error,
    released: [] as unknown[],
    tracked: [] as unknown[],
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../lib/analytics', () => ({ track: (...event: unknown[]) => phone.tracked.push(event) }));
vi.mock('../../../lib/auth-store', () => ({}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../highlight-share/render-artwork', () => ({
  renderInstagramArtwork: ({ style }: { style: string }, _generation: number, signal: AbortSignal) => {
    phone.drawn.push({ style, signal });
    return phone.drawing ? phone.drawing() : Promise.resolve(`${style}.png`);
  },
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => phone.sizes[uri] ?? null },
}));
/** A new file in the cache, for as long as the phone lets it be. */
const made = (uri: string) => {
  phone.sizes[uri] = 100;
  return uri;
};
vi.mock('../../../lib/temporary-share-image', () => ({
  withTemporaryShareImage: async (image: string, _generation: number, send: (uri: string) => Promise<void>) =>
    send(`cache/${image}`),
  copyClipForSharing: async (uri: string) => {
    phone.copies.push(uri);
    return { uri: made('cache/copy.mov'), release: (handedOver: boolean) => phone.released.push(['copy', handedOver]) };
  },
  releaseClip: (uri: string, _generation: number, handedOver: boolean) => phone.released.push([uri, handedOver]),
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => phone.hasModule,
  isInstagramAvailable: async () => phone.hasInstagram,
  isReelVideoAvailable: async () => phone.opensAlone && phone.hasInstagram,
  isBetaReelAvailable: async () => phone.opensWithCaption && phone.hasInstagram,
  openReelVideo: async (sent: unknown) => {
    if (phone.outcome instanceof Error) {
      throw phone.outcome;
    }
    phone.opened.push(sent);
    return phone.outcome;
  },
  shareInstagramArtwork: async (sent: unknown) => {
    if (phone.outcome instanceof Error) {
      throw phone.outcome;
    }
    phone.opened.push(sent);
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  isVideoCutAvailable: () => phone.canCut,
  cutVideo: (request: VideoCutRequest, options: unknown) => {
    phone.cuts.push([request, options]);
    const seconds = request.endSeconds - request.startSeconds;
    return phone.cutting ? phone.cutting() : Promise.resolve({ uri: made('cache/cut.mp4'), seconds });
  },
}));

import { VideoCutError } from '../../../../modules/video-cut/src';
import { useReelShare } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { appGoes, native, resetNative } from './fake-native';

const WHOLE: VideoEdit = {
  version: 1,
  trim: { startMs: 0, endMs: 19_000 },
  muted: false,
  coverAtMs: null,
  layers: [],
};
const TRIMMED: VideoEdit = { ...WHOLE, trim: { startMs: 2_000, endMs: 18_000 } };
const target = {
  climb: { boardName: 'kilter', uuid: 'abc' },
  sticker: { climbUuid: 'abc' },
  caption: 'Floats Your Boat V3',
} as unknown as VideoPostTarget;

const opens = vi.fn();
type Source = {
  privateSource?: boolean;
  cutQueued?: boolean;
  edit?: VideoEdit;
  keptEdit?: VideoEdit;
  from?: VideoPostTarget;
};
async function open({
  privateSource = false,
  cutQueued = false,
  edit = WHOLE,
  keptEdit = edit,
  from = target,
}: Source = {}) {
  const kept = {
    uri: 'kept/one.mov',
    edit: keptEdit,
    isCut: cutQueued,
    clipMs: cutQueued ? keptEdit.trim.endMs : 19_000,
  };
  const view = renderHook(() =>
    useReelShare({
      target: from,
      privateSource,
      pickedUri: 'picked.mov',
      kept,
      edit,
      clipMs: 19_000,
      bytes: 100,
      generation: 1,
      onOpened: opens,
    }),
  );
  await act(async () => {});
  const share = () => act(async () => view.result.current.share());
  return { ...view, share };
}

beforeEach(() => {
  resetNative();
  opens.mockClear();
  Object.assign(phone, {
    hasModule: true,
    hasInstagram: true,
    opensAlone: true,
    opensWithCaption: true,
    canCut: true,
    drawn: [],
    drawing: null,
    cuts: [],
    cutting: null,
    copies: [],
    sizes: { 'picked.mov': 100, 'kept/one.mov': 100 },
    opened: [],
    outcome: 'opened',
    released: [],
    tracked: [],
  });
});
afterEach(cleanup);

describe('what can go to Instagram', () => {
  it.each([
    ['a binary from before sharing', { hasModule: false }, 'old-app', []],
    ['no Instagram', { hasInstagram: false }, 'no-instagram', []],
    ['a binary that needs a sticker', { opensAlone: false }, 'ready', ['beta', 'text']],
    ['one that can do neither', { opensAlone: false, opensWithCaption: false }, 'old-app', []],
    ['the newest one', {}, 'ready', ['beta', 'text', 'none']],
  ])('goes by the phone: %s', async (_what, changes, state, choices) => {
    Object.assign(phone, changes);
    const { result } = await open();
    expect(result.current).toMatchObject({ state, choices });
  });

  it('has only the video on a spray wall, and nothing on a binary that needs a sticker', async () => {
    const spray = { ...target, sticker: null };
    const { result } = await open({ from: spray });
    expect(result.current).toMatchObject({ state: 'ready', choices: ['none'], choice: 'none' });
    expect(phone.drawn).toEqual([]);
    cleanup();
    phone.opensAlone = false;
    expect((await open({ from: spray })).result.current).toMatchObject({ state: 'old-app', choices: [] });
  });

  it('looks again when they come back, for Instagram can have been installed meanwhile', async () => {
    phone.hasInstagram = false;
    const { result } = await open();
    phone.hasInstagram = true;
    await act(async () => appGoes('active'));
    expect(result.current.state).toBe('ready');
  });
});

describe('Share to Reels', () => {
  it('waits for Share and hands over a separate copy of the approved archive export', async () => {
    const edit = { ...TRIMMED, muted: true };
    const { share } = await open({
      privateSource: true,
      cutQueued: true,
      edit,
      keptEdit: editOfCut(edit, 16000),
      from: { ...target, sticker: null },
    });
    expect(phone.opened).toEqual([]);
    expect(phone.copies).toEqual([]);
    await share();
    expect(phone.copies).toEqual(['kept/one.mov']);
    expect(phone.opened).toMatchObject([{ videoUri: 'cache/copy.mov' }]);
    expect(phone.cuts).toEqual([]);
  });
  it('never lends the private original even if the whole video was selected', async () => {
    const { share } = await open({ privateSource: true, from: { ...target, sticker: null } });
    await share();
    expect(phone.cuts).toMatchObject([
      [{ sourceUri: 'picked.mov', startSeconds: 0, endSeconds: 19 }, expect.anything()],
    ]);
    expect(phone.opened).toMatchObject([{ videoUri: 'cache/cut.mp4' }]);
  });

  it('waits for a separate tap and hands off only the early cut from a seven-minute send', async () => {
    const pickedUri = 'archive/long.mp4';
    phone.sizes[pickedUri] = 2_200_000_000;
    const edit = { ...WHOLE, trim: { startMs: 207000, endMs: 228000 }, coverAtMs: 217500, muted: true };
    const { result, unmount } = renderHook(() =>
      useReelShare({
        target,
        pickedUri,
        privateSource: true,
        kept: null,
        edit,
        clipMs: 420000,
        bytes: phone.sizes[pickedUri],
        generation: 1,
        startsWith: 'none',
        onOpened: opens,
      }),
    );
    await act(async () => {});
    expect(result.current.plan).toEqual({ cut: true, extra: 'none', fit: 'ok' });
    expect(phone.cuts).toEqual([]);
    expect(phone.opened).toEqual([]);
    await act(async () => result.current.share());
    expect(phone.cuts).toEqual([
      [
        { sourceUri: pickedUri, startSeconds: 207, endSeconds: 228, muted: true, maxBytes: 45000000 },
        expect.anything(),
      ],
    ]);
    expect(phone.opened).toEqual([{ videoUri: 'cache/cut.mp4', stickerUri: undefined, caption: target.caption }]);
    unmount();
    expect(phone.released).toEqual([['cache/cut.mp4', true]]);
  });

  it.each(['picked.mov', 'kept/one.mov'])('rejects an exporter returning the original %s', async (uri) => {
    phone.cutting = async () => ({ uri });
    const { share } = await open({ privateSource: true, from: { ...target, sticker: null } });
    await share();
    expect(phone.opened).toEqual([]);
    expect(phone.released).toEqual([]);
  });

  it('opens Instagram with the picked file, the sticker and the caption', async () => {
    const { result, share } = await open();
    expect(result.current.stickerImage).toBe('beta.png');
    await share();
    expect(phone.opened).toEqual([
      { videoUri: 'picked.mov', stickerUri: 'cache/beta.png', caption: 'Floats Your Boat V3' },
    ]);
    // The sticker that was on the screen, not another one.
    expect(phone.drawn).toHaveLength(1);
    expect(result.current).toMatchObject({ hasOpened: true, failure: null, isSharing: false });
    expect(opens).toHaveBeenCalledOnce();
    expect(phone.tracked).toEqual([
      ['Beta Instagram Opened', { boardType: 'kilter', climbUuid: 'abc', opened: true, usedFallback: false }],
    ]);
  });

  it('goes the old way, with a sticker, on a binary that has only that', async () => {
    phone.opensAlone = false;
    const { result, share } = await open();
    act(() => result.current.choose('text'));
    await share();
    expect(phone.opened).toEqual([
      {
        action: 'reel',
        imageUri: 'cache/text.png',
        sticker: true,
        videoUri: 'picked.mov',
        caption: 'Floats Your Boat V3',
      },
    ]);
  });

  it('sends the video alone for None', async () => {
    const { result, share } = await open();
    act(() => result.current.choose('none'));
    await share();
    expect(phone.opened).toEqual([{ videoUri: 'picked.mov', stickerUri: undefined, caption: 'Floats Your Boat V3' }]);
  });

  it('cuts out the kept part once, also for Open Instagram again', async () => {
    const { share, unmount } = await open({ edit: TRIMMED });
    await share();
    await share();
    expect(phone.cuts).toEqual([
      [
        { sourceUri: 'picked.mov', startSeconds: 2, endSeconds: 18, muted: false, maxBytes: 45_000_000 },
        expect.anything(),
      ],
    ]);
    expect(phone.opened).toMatchObject([{ videoUri: 'cache/cut.mp4' }, { videoUri: 'cache/cut.mp4' }]);
    expect(phone.released).toEqual([]);
    unmount();
    // Instagram may still be reading it.
    expect(phone.released).toEqual([['cache/cut.mp4', true]]);
  });

  it('sends the whole video, and says so, when this binary can not cut', async () => {
    phone.canCut = false;
    const { result, share } = await open({ edit: TRIMMED });
    expect(result.current.plan.extra).toBe('whole');
    await share();
    expect([phone.cuts, phone.opened]).toMatchObject([[], [{ videoUri: 'picked.mov' }]]);
  });

  it('takes the queue’s copy when the phone has cleared the picked one', async () => {
    phone.sizes = { 'kept/one.mov': 100 };
    const { share } = await open();
    await share();
    expect(phone.copies).toEqual(['kept/one.mov']);
    expect(phone.opened).toMatchObject([{ videoUri: 'cache/copy.mov' }]);
  });

  it('makes the kept part again when the phone cleared it while they were in Instagram', async () => {
    const { result, share } = await open({ edit: TRIMMED });
    await share();
    phone.sizes = { 'kept/one.mov': 100 };
    await share();
    expect(phone.cuts).toMatchObject([
      [{ sourceUri: 'picked.mov' }, {}],
      [{ sourceUri: 'kept/one.mov', startSeconds: 2, endSeconds: 18 }, {}],
    ]);
    expect([phone.opened.length, result.current.failure]).toEqual([2, null]);
  });

  it('cuts the queue’s copy of a large video by its own trim, because that one starts where the trim did', async () => {
    phone.sizes = { 'kept/one.mov': 100 };
    const { share } = await open({ edit: { ...TRIMMED, muted: true }, keptEdit: editOfCut(TRIMMED, 16_000) });
    await share();
    expect(phone.cuts).toMatchObject([
      [{ sourceUri: 'kept/one.mov', startSeconds: 0, endSeconds: 16, muted: true }, {}],
    ]);
  });

  it('starts once for two fast taps', async () => {
    const { result } = await open();
    await act(async () => {
      result.current.share();
      result.current.share();
    });
    expect(phone.opened).toHaveLength(1);
  });

  it('keeps the sticker that is on its way chosen', async () => {
    phone.cutting = () => new Promise(() => {});
    const { result, share } = await open({ edit: TRIMMED });
    await share();
    act(() => result.current.choose('none'));
    expect(result.current).toMatchObject({ choice: 'beta', isSharing: true });
  });

  it('does not start for a video that Reels does not take', async () => {
    const { result, share } = await open({ edit: { ...WHOLE, trim: { startMs: 0, endMs: 2_000 } } });
    await share();
    expect([result.current.plan.fit, phone.opened, phone.cuts]).toEqual(['too-short', [], []]);
  });
});

describe('when it does not work', () => {
  it('says the sticker is missing, and asks for it again at the next try', async () => {
    phone.drawing = () => Promise.reject(new Error('offline'));
    const { result, share } = await open();
    expect(result.current.stickerImage).toBeNull();
    await share();
    expect([result.current.failure, phone.opened]).toEqual(['sticker', []]);
    phone.drawing = null;
    await share();
    expect([result.current.failure, phone.opened.length]).toEqual([null, 1]);
  });

  it.each([
    ['clip', () => new Error('codec')],
    ['phone-full', () => new VideoCutError('ERR_NO_SPACE', 'full')],
  ])('tells a %s failure of the cutter apart', async (failure, error) => {
    phone.cutting = () => Promise.reject(error());
    const { result, share } = await open({ edit: TRIMMED });
    await share();
    expect(result.current).toMatchObject({ failure, hasOpened: false });
  });

  it.each([['unavailable' as const], [new Error('gone')]])('says it when Instagram does not open', async (outcome) => {
    phone.outcome = outcome;
    const { result, share } = await open();
    await share();
    expect(result.current).toMatchObject({ failure: 'instagram', hasOpened: false, isSharing: false });
    expect([opens.mock.calls, phone.tracked]).toEqual([[], []]);
  });

  it('stops a cut when the screen goes, and opens nothing after that', async () => {
    let finish = (_cut: { uri: string }) => {};
    phone.cutting = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const { share, unmount } = await open({ edit: TRIMMED });
    await share();
    const [, { signal }] = phone.cuts[0] as [unknown, { signal: AbortSignal }];
    unmount();
    expect(signal.aborted).toBe(true);
    // The cut was done just before that: its file still goes.
    await act(async () => finish({ uri: 'cache/late.mp4' }));
    expect([phone.opened, phone.released]).toEqual([[], [['cache/late.mp4', false]]]);
  });

  it('opens nothing when the screen went while the sticker was still on its way', async () => {
    let finish = (_image: string) => {};
    phone.drawing = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const { share, unmount } = await open();
    await share();
    unmount();
    await act(async () => finish('beta.png'));
    expect(phone.opened).toEqual([]);
  });

  it('stops drawing a sticker nobody waits for', async () => {
    phone.drawing = () => new Promise(() => {});
    const { result } = await open();
    act(() => result.current.choose('text'));
    expect(phone.drawn.map(({ style, signal }) => [style, signal.aborted])).toEqual([
      ['beta', true],
      ['text', false],
    ]);
    expect(result.current.stickerImage).toBeUndefined();
  });

  it('is the same on Android', async () => {
    native.os = 'android';
    const { share } = await open();
    await share();
    expect(phone.opened).toHaveLength(1);
  });
});
