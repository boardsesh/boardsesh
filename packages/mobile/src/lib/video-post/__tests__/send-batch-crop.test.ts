import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAWN_FRAME, editOfCut, trimLength, type VideoLayout } from '@boardsesh/video-edit';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';
import { NoSmallerCopy, type ClipToSend, type PickedClip } from '../smaller-copy';
import { queueSends, type ApprovedSend } from '../send-batch';
import { choice, video } from './approved-send';

// Several sends in one go, some of them cropped. The rest of posting a selection is in send-batch.test.ts.

const phone = vi.hoisted(() => ({
  canCrop: true,
  queue: vi.fn(),
  make: vi.fn<(clip: PickedClip) => Promise<ClipToSend | null>>(),
}));
vi.mock('../phone-copy', () => ({ makeSmallerCopyHere: phone.make }));
vi.mock('../climb-video-requests', () => ({ userVideos: async () => [] }));
vi.mock('../video-posts', () => ({ postViews: { onClimb: () => [], byId: () => ({ uri: 'queue-copy' }) } }));
vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../video-edit/exporter', () => ({
  cropTools: () => ({ canCrop: phone.canCrop, canZoom: phone.canCrop }),
}));
vi.mock('../use-video-posts', () => ({ videoPostActions: { post: phone.queue } }));

const LEFT: VideoLayout = { fit: 'fill', focusX: 0.2, focusY: 0.5 };
const approved = (id: string, size: Partial<Attempt> = {}, layout?: VideoLayout): ApprovedSend => {
  const item = choice(id);
  return { ...item, attempt: { ...item.attempt, ...size }, edit: { ...item.edit, ...(layout && { layout }) } };
};
const SIDEWAYS = { width: 1920, height: 1080 };

async function post(...selected: ApprovedSend[]) {
  const onSkipped = vi.fn();
  const archive = {
    owner: 'alice',
    current: () => true,
    edit: async () => {},
    change: async (ids: string[], apply: (id: string) => Promise<void>) => void (await Promise.all(ids.map(apply))),
    run: async (work: () => Promise<Attempt[]>) => work(),
    catalog: {
      byIds: async ([id]: string[]) => [selected.find(({ attempt }) => attempt.id === id)?.attempt ?? video(id)],
    },
    uri: (id: string) => 'source-' + id,
    films: { hold: () => () => {} },
  } as unknown as Archive;
  await queueSends({
    archive,
    selected,
    waitForWifi: false,
    generation: 1,
    signal: new AbortController().signal,
    mayFetch: async () => true,
    isMetered: async () => true,
    isLogStillGood: async () => true,
    onQueued: () => {},
    onLogSaved: () => {},
    onSkipped,
  });
  return { skipped: onSkipped.mock.calls, posted: phone.queue.mock.calls.map(([{ uri }]) => uri) };
}

beforeEach(() => {
  vi.resetAllMocks();
  phone.canCrop = true;
  phone.queue.mockResolvedValue('post');
  phone.make.mockImplementation(async (clip) => {
    const clipMs = trimLength(clip.edit);
    return { uri: 'cut-' + clip.uri, edit: editOfCut(clip.edit, clipMs), clipMs, isCut: true, release: () => {} };
  });
});

describe('a selection with a cropped send', () => {
  it('cuts each to the crop that was approved for it, and leaves an upright one alone', async () => {
    const { posted } = await post(approved('a', SIDEWAYS, LEFT), approved('b'));
    expect(posted).toEqual(['cut-source-a', 'cut-source-b']);
    expect(phone.make.mock.calls.map(([{ frame }]) => frame)).toEqual([{ ...DRAWN_FRAME, ...LEFT }, null]);
    // The file is cropped already, so the queue hears nothing of it.
    expect(phone.queue.mock.calls[0][0].edit).not.toHaveProperty('layout');
  });

  it('skips one that could not be cropped, says that, and goes on with the next', async () => {
    phone.make.mockRejectedValueOnce(new NoSmallerCopy('not-cropped'));
    const { posted, skipped } = await post(approved('a', SIDEWAYS, LEFT), approved('b'));
    expect([posted, skipped]).toEqual([['cut-source-b'], [['a', 'not-cropped']]]);
  });

  it('never posts one of another shape from a build that can’t crop', async () => {
    phone.canCrop = false;
    const { posted } = await post(approved('a', SIDEWAYS, LEFT), approved('b'));
    expect(posted).toEqual(['cut-source-b']);
  });
});
