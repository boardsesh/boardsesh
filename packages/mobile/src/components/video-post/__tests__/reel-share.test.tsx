// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutRequest } from '../../../../modules/video-cut/src';

const { phone } = vi.hoisted(() => ({
  phone: {
    // What this binary has, and whether Instagram is there.
    hasModule: true,
    hasInstagram: true,
    opensAlone: true,
    canCut: true,
    canDraw: true,
    // What happens on the way.
    cuts: [] as unknown[],
    cutting: null as (() => Promise<{ uri: string }>) | null,
    sizes: {} as Record<string, number>,
    opened: [] as unknown[],
    outcome: 'opened' as 'opened' | 'unavailable' | Error,
    released: [] as unknown[],
    tracked: [] as unknown[],
    reported: 0,
  },
}));
vi.mock('../../../../modules/video-cut/src/pair', () => ({
  canSaveVideo: () => true,
  saveVideo: vi.fn(async () => 'saved'),
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/analytics', () => ({ track: (...event: unknown[]) => phone.tracked.push(event) }));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => phone.canDraw }));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => phone.sizes[uri] ?? null },
}));
/** A new file in the cache, for as long as the phone lets it be. */
const made = (uri: string) => {
  phone.sizes[uri] = 100;
  return uri;
};
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (uri: string, _generation: number, handedOver: boolean) => phone.released.push([uri, handedOver]),
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => phone.hasModule,
  isInstagramAvailable: async () => phone.hasInstagram,
  isReelVideoAvailable: async () => phone.opensAlone && phone.hasInstagram,
  openReelVideo: async (sent: unknown) => {
    if (phone.outcome instanceof Error) {
      throw phone.outcome;
    }
    phone.opened.push(sent);
    return phone.outcome;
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
  sticker: null,
  caption: 'Floats Your Boat V3',
} as unknown as VideoPostTarget;

const opens = vi.fn();
type Source = Partial<Parameters<typeof useReelShare>[0]>;
async function open(changes: Source = {}) {
  const source: Parameters<typeof useReelShare>[0] = {
    target,
    uri: 'picked.mov',
    edit: WHOLE,
    clipMs: 19_000,
    bytes: 100,
    isLent: false,
    isPosted: true,
    generation: 1,
    draw: () => Promise.reject(new Error('Nothing has to be drawn')),
    onOpened: opens,
    ...changes,
  };
  const view = renderHook(() => useReelShare(source));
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
    canCut: true,
    canDraw: true,
    cuts: [],
    cutting: null,
    sizes: { 'picked.mov': 100 },
    opened: [],
    outcome: 'opened',
    released: [],
    tracked: [],
    reported: 0,
  });
});
afterEach(cleanup);

describe('what can go to Instagram', () => {
  it.each([
    ['a binary from before sharing', { hasModule: false }, 'old-app'],
    ['a binary that can not draw', { canDraw: false }, 'old-app'],
    ['no Instagram', { hasInstagram: false }, 'no-instagram'],
    ['a binary that needs a sticker of Instagram’s own', { opensAlone: false }, 'old-app'],
    ['the newest one', {}, null],
  ])('goes by the phone: %s', async (_what, changes, obstacle) => {
    Object.assign(phone, changes);
    const { result, share } = await open();
    expect(result.current.obstacle).toBe(obstacle);
    await share();
    expect(phone.opened).toHaveLength(obstacle === null ? 1 : 0);
  });

  it('looks again when they come back, for Instagram can have been installed meanwhile', async () => {
    phone.hasInstagram = false;
    const { result } = await open();
    phone.hasInstagram = true;
    await act(async () => appGoes('active'));
    expect(result.current.obstacle).toBeNull();
  });
});

describe('a video from the climber’s own library', () => {
  const lent = { isLent: true, isPosted: false };

  it('waits for Share, and never lends the original, even if all of it goes', async () => {
    const { share } = await open(lent);
    expect([phone.opened, phone.cuts]).toEqual([[], []]);
    await share();
    expect(phone.cuts).toMatchObject([[{ sourceUri: 'picked.mov', startSeconds: 0, endSeconds: 19 }, {}]]);
    expect(phone.opened).toMatchObject([{ videoUri: 'cache/cut.mp4' }]);
  });

  it('hands off only the early cut from a seven-minute send', async () => {
    const uri = 'archive/long.mp4';
    phone.sizes[uri] = 2_200_000_000;
    const edit = { ...WHOLE, trim: { startMs: 207000, endMs: 228000 }, coverAtMs: 217500, muted: true };
    const { share, unmount } = await open({ ...lent, uri, edit, clipMs: 420000, bytes: phone.sizes[uri] });
    await share();
    expect(phone.cuts).toEqual([
      [{ sourceUri: uri, startSeconds: 207, endSeconds: 228, muted: true, maxBytes: 45000000 }, expect.anything()],
    ]);
    expect(phone.opened).toEqual([{ videoUri: 'cache/cut.mp4', caption: target.caption }]);
    unmount();
    expect(phone.released).toEqual([['cache/cut.mp4', true]]);
  });

  it('never goes when the exporter answers with the original itself', async () => {
    phone.cutting = async () => ({ uri: 'picked.mov' });
    const { result, share } = await open(lent);
    await share();
    expect([result.current.failure, phone.opened, phone.released]).toEqual(['clip', [], []]);
  });

  it('is counted only as shared, and never reported, whatever happens to it', async () => {
    const { share } = await open(lent);
    await share();
    const shared = [['Video Shared Out', { target: 'reels' }]];
    expect([phone.opened.length, opens.mock.calls.length, phone.tracked]).toEqual([1, 1, shared]);
    phone.tracked = [];
    cleanup();
    phone.cutting = () => Promise.reject(new Error('codec'));
    await (await open(lent)).share();
    cleanup();
    phone.cutting = null;
    phone.outcome = new Error('gone');
    await (await open(lent)).share();
    expect([phone.tracked, phone.reported]).toEqual([[], 0]);
  });
});

describe('Share', () => {
  it('opens Instagram with the picked file and the caption', async () => {
    const { result, share } = await open();
    await share();
    expect(phone.opened).toEqual([{ videoUri: 'picked.mov', caption: 'Floats Your Boat V3' }]);
    expect(result.current).toMatchObject({ hasOpened: true, failure: null, isSharing: false });
    expect(opens).toHaveBeenCalledOnce();
    expect(phone.tracked).toEqual([
      ['Video Shared Out', { target: 'reels' }],
      ['Beta Instagram Opened', { boardType: 'kilter', climbUuid: 'abc', opened: true, usedFallback: false }],
    ]);
  });

  it('refuses a truncated whole download both for Photos and for another Instagram handoff', async () => {
    const { result, share } = await open();
    await share();
    phone.sizes['picked.mov'] = 77;
    await share();
    expect(result.current.failure).toBe('changed');
    await act(async () => result.current.photos?.save());
    expect(result.current.photos?.state).toBe('changed');
    await share();
    expect(phone.opened).toHaveLength(1);
    expect(phone.cuts).toEqual([]);
    expect(phone.released).toEqual([]);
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

  it('makes the kept part again when the phone cleared it while they were in Instagram', async () => {
    const { result, share } = await open({ edit: TRIMMED });
    await share();
    phone.sizes = { 'picked.mov': 100 };
    await share();
    expect([phone.cuts.length, phone.opened.length, result.current.failure]).toEqual([2, 2, null]);
  });

  it('starts once for two fast taps', async () => {
    const { result } = await open();
    await act(async () => {
      result.current.share();
      result.current.share();
    });
    expect(phone.opened).toHaveLength(1);
  });

  it('does not start for a video that Reels does not take', async () => {
    const { result, share } = await open({ edit: { ...WHOLE, trim: { startMs: 0, endMs: 2_000 } } });
    await share();
    expect([result.current.obstacle, phone.opened, phone.cuts]).toEqual(['too-short', [], []]);
  });

  it('is the same on Android', async () => {
    native.os = 'android';
    const { share } = await open();
    await share();
    expect(phone.opened).toHaveLength(1);
  });
});

describe('when it does not work', () => {
  it.each([
    ['clip', () => new Error('codec')],
    ['phone-full', () => new VideoCutError('ERR_NO_SPACE', 'full')],
  ])('tells a %s failure of the cutter apart', async (failure, error) => {
    phone.cutting = () => Promise.reject(error());
    const { result, share } = await open({ edit: TRIMMED });
    await share();
    expect(result.current).toMatchObject({ failure, hasOpened: false });
  });

  it('is about the file, when the phone has cleared that', async () => {
    phone.sizes = {};
    const { result, share } = await open();
    await share();
    expect([result.current.failure, phone.opened]).toEqual(['clip', []]);
  });

  it.each([['unavailable' as const], [new Error('gone')]])('says it when Instagram does not open', async (outcome) => {
    phone.outcome = outcome;
    const { result, share } = await open();
    await share();
    expect(result.current).toMatchObject({ failure: 'instagram', hasOpened: false, isSharing: false });
    expect([opens.mock.calls, phone.tracked]).toEqual([[], []]);
  });

  it('says it no more once they change something about the video', async () => {
    phone.cutting = () => Promise.reject(new Error('codec'));
    const { result, rerender } = renderHook(
      ({ edit }) =>
        useReelShare({
          target,
          uri: 'picked.mov',
          edit,
          clipMs: 19_000,
          bytes: 100,
          isLent: false,
          isPosted: true,
          generation: 1,
          draw: () => Promise.reject(new Error('Nothing has to be drawn')),
          onOpened: opens,
        }),
      { initialProps: { edit: TRIMMED } },
    );
    await act(async () => {});
    await act(async () => result.current.share());
    expect(result.current.failure).toBe('clip');
    rerender({ edit: { ...TRIMMED, muted: true } });
    expect(result.current.failure).toBeNull();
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
});
