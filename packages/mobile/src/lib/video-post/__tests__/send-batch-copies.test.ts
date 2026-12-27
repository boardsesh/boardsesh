import { beforeEach, describe, expect, it, vi } from 'vitest';
import { editOfCut, trimLength } from '@boardsesh/video-edit';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';
import { copyLimit, NoSmallerCopy, type ClipToSend, type PickedClip } from '../smaller-copy';
import { queueSends } from '../send-batch';
import { choice, video } from './approved-send';

// The copies that a selection of sends goes up as: how large they may be, and what is said when there is none.
// The rest of posting a selection is in send-batch.test.ts.

const phone = vi.hoisted(() => ({
  queue: vi.fn(),
  make: vi.fn<(clip: PickedClip) => Promise<ClipToSend | null>>(),
}));
vi.mock('../phone-copy', () => ({ makeSmallerCopyHere: phone.make }));
vi.mock('../climb-video-requests', () => ({ userVideos: async () => [] }));
vi.mock('../video-posts', () => ({ postViews: { onClimb: () => [], byId: () => ({ uri: 'queue-copy' }) } }));
vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../video-edit/exporter', () => ({ cropTools: () => ({ canCrop: false, canZoom: false }) }));
vi.mock('../use-video-posts', () => ({ videoPostActions: { post: phone.queue } }));

const exported = async (clip: PickedClip) => {
  const clipMs = trimLength(clip.edit);
  return { uri: 'cut-' + clip.uri, edit: editOfCut(clip.edit, clipMs), clipMs, isCut: true, release: () => {} };
};

async function post(ids: string[], isMetered: () => boolean, waitForWifi = false) {
  const onSkipped = vi.fn();
  const large = (id: string): Attempt => ({ ...video(id), bytes: 240_000_000 });
  const archive = {
    owner: 'alice',
    current: () => true,
    edit: async () => {},
    change: async (changed: string[], apply: (id: string) => Promise<void>) =>
      void (await Promise.all(changed.map(apply))),
    run: async (work: () => Promise<Attempt[]>) => work(),
    catalog: { byIds: async ([id]: string[]) => [large(id)] },
    uri: (id: string) => 'source-' + id,
    films: { hold: () => () => {} },
  } as unknown as Archive;
  await queueSends({
    archive,
    selected: ids.map((id) => ({ ...choice(id), attempt: large(id) })),
    generation: 1,
    signal: new AbortController().signal,
    mayFetch: async () => true,
    isMetered: async () => isMetered(),
    waitForWifi,
    isLogStillGood: async () => true,
    onQueued: () => {},
    onLogSaved: () => {},
    onSkipped,
  });
  return onSkipped.mock.calls;
}

beforeEach(() => {
  vi.resetAllMocks();
  phone.make.mockImplementation(exported);
  phone.queue.mockResolvedValue('post');
});

describe('the copies of a selection', () => {
  it.each([false, true])('go by the connection before each cut, wait for Wi-Fi: %s', async (waitForWifi) => {
    let isMetered = false;
    phone.make.mockImplementation(async (clip) => {
      // They walk out of the gym while the second one is being cut.
      isMetered = phone.make.mock.calls.length >= 2;
      return exported(clip);
    });
    expect(await post(['a', 'b', 'c', 'd'], () => isMetered, waitForWifi)).toEqual([]);
    for (let index = 1; index <= 4; index++) {
      expect(phone.queue).toHaveBeenNthCalledWith(index, expect.objectContaining({ waitForWifi }));
    }
    const cuts = phone.make.mock.calls.map(([clip]) => [clip.requireCut, copyLimit(clip)]);
    expect(cuts).toEqual([
      [true, 200_000_000],
      [true, 200_000_000],
      [true, 45_000_000],
      [true, 45_000_000],
    ]);
  });

  it('say that the phone is full, and nothing about the climb', async () => {
    phone.make.mockRejectedValueOnce(new NoSmallerCopy('phone-full'));
    phone.make.mockRejectedValueOnce(new NoSmallerCopy('file-gone'));
    expect(await post(['a', 'b', 'c'], () => true)).toEqual([
      ['a', 'phone-full'],
      ['b', 'other'],
    ]);
    expect(phone.queue).toHaveBeenCalledTimes(1);
  });
});
