// @vitest-environment jsdom
//
// The file that goes to Instagram of a cropped post: the same crop, once. Other posts are in reel-copy.test.tsx and
// reel-drawn.test.tsx.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutRequest } from '../../../../modules/video-cut/src';

const { phone } = vi.hoisted(() => ({
  phone: {
    /** The files that are there. */
    files: new Set<string>(),
    cuts: [] as VideoCutRequest[],
    copies: [] as string[],
    opened: [] as string[],
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../highlight-share/render-artwork', () => ({ renderInstagramArtwork: async () => 'sticker.png' }));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => (phone.files.has(uri) ? 100 : null) },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: () => {},
  copyClipForSharing: async (from: string) => {
    if (!phone.files.has(from)) {
      throw new Error('no copy');
    }
    phone.copies.push(from);
    phone.files.add('copy.mp4');
    return { uri: 'copy.mp4', release: () => {} };
  },
}));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => true,
  isReelVideoAvailable: async () => true,
  isBetaReelAvailable: async () => true,
  openReelVideo: async ({ videoUri }: { videoUri: string }) => {
    phone.opened.push(videoUri);
    return 'opened';
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {},
  isVideoCutAvailable: () => true,
  cutVideo: async (request: VideoCutRequest) => {
    phone.cuts.push(request);
    phone.files.add('cut.mp4');
    return { uri: 'cut.mp4', seconds: request.endSeconds - request.startSeconds };
  },
}));

import { cleanEdit, defaultEdit, drawnLength, editOfCut, postFrame, type VideoEdit } from '@boardsesh/video-edit';
import type { DrawClip } from '../use-reel-clip';
import { useReelShare } from '../use-reel-share';
import type { VideoPostTarget } from '../video-post-target';
import { resetNative } from './fake-native';

const CROPPED: VideoEdit = {
  ...defaultEdit(19_000),
  trim: { startMs: 2_000, endMs: 18_000 },
  layout: { fit: 'fill', focusX: 0.2, focusY: 0.5 },
};
const FITTED: VideoEdit = { ...CROPPED, layout: { fit: 'fit', focusX: 0.2, focusY: 0.5 } };
const FRAME = postFrame(CROPPED, { width: 1920, height: 1080 });
const target = { climb: { boardName: 'kilter', uuid: 'abc' }, sticker: {}, caption: '' } as unknown as VideoPostTarget;
/** What the queue has: the crop that went up. */
const KEPT = { uri: 'kept.mp4', edit: editOfCut(cleanEdit(CROPPED), 16_000), clipMs: 16_000, isCut: true };
const drawings: { from: string; edit: VideoEdit }[] = [];
const draw: DrawClip = async (from, edit) => {
  drawings.push({ from, edit });
  phone.files.add('drawn.mp4');
  return { uri: 'drawn.mp4', seconds: drawnLength(edit) / 1000 };
};

/** Shares the post, and gives what went wrong. */
async function share(edit: VideoEdit, how: { draw?: DrawClip } = {}) {
  const { result } = renderHook(() =>
    useReelShare({
      target,
      pickedUri: 'picked.mov',
      kept: KEPT,
      frame: FRAME,
      edit,
      clipMs: 19_000,
      bytes: 100,
      generation: 1,
      startsWith: 'none',
      onOpened: () => {},
      ...how,
    }),
  );
  await act(async () => {});
  await act(async () => result.current.share());
  return result.current.failure;
}

beforeEach(() => {
  resetNative();
  drawings.length = 0;
  Object.assign(phone, { files: new Set(['picked.mov', 'kept.mp4']), cuts: [], copies: [], opened: [] });
});
afterEach(cleanup);

describe('a cropped post on Instagram', () => {
  it('is the file that went up, and is not cropped again', async () => {
    expect(await share(CROPPED)).toBeNull();
    expect([phone.copies, phone.cuts, phone.opened]).toEqual([['kept.mp4'], [], ['copy.mp4']]);
  });

  it('is cropped the same way from the picked video when that file is gone', async () => {
    phone.files.delete('kept.mp4');
    expect(await share(CROPPED)).toBeNull();
    expect(phone.cuts).toMatchObject([{ sourceUri: 'picked.mov', startSeconds: 2, endSeconds: 18, frame: FRAME }]);
    expect(phone.opened).toEqual(['cut.mp4']);
  });

  it('is never the picked video as it is, also when nothing was cut off its ends', async () => {
    phone.files.delete('kept.mp4');
    const whole = { ...CROPPED, trim: defaultEdit(19_000).trim };
    expect(await share(whole)).toBeNull();
    expect(phone.cuts).toMatchObject([{ frame: FRAME }]);
    expect(phone.opened).toEqual(['cut.mp4']);
  });

  it('is drawn on from the picked video, with the crop in the edit', async () => {
    expect(await share(CROPPED, { draw })).toBeNull();
    expect(drawings).toEqual([{ from: 'picked.mov', edit: CROPPED }]);
  });

  it('is drawn on from the file that went up when the picked one is gone, without cropping that again', async () => {
    phone.files.delete('picked.mov');
    expect(await share(CROPPED, { draw })).toBeNull();
    expect(drawings).toMatchObject([
      { from: 'kept.mp4', edit: { trim: KEPT.edit.trim, layout: { fit: 'fill', focusX: 0.5, focusY: 0.5 } } },
    ]);
  });

  it('shows no more than it can: all of the clip needs the picked video', async () => {
    expect(await share(FITTED, { draw })).toBeNull();
    expect(drawings).toMatchObject([{ from: 'picked.mov', edit: { layout: { fit: 'fit' } } }]);
    cleanup();
    phone.files.delete('picked.mov');
    expect(await share(FITTED, { draw })).toBe('drawing');
    expect(phone.opened).toHaveLength(1);
  });
});
