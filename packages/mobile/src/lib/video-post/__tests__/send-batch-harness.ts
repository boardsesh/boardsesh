import { beforeEach, vi } from 'vitest';
import { editOfCut, trimLength } from '@boardsesh/video-edit';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';
import type { PickedClip, ClipToSend } from '../smaller-copy';
import type { SendToPost } from '../send-batch';
import { choice, video } from './approved-send';

const phone = vi.hoisted(() => ({
  posts: vi.fn(),
  queue: vi.fn(),
  local: vi.fn(),
  /** The queue and its jobs, for a test that has those. */
  videoPosts: {},
  byId: vi.fn(),
  make: vi.fn<(clip: PickedClip) => Promise<ClipToSend | null>>(),
  release: vi.fn(),
}));
vi.mock('../phone-copy', () => ({ makeSmallerCopyHere: phone.make }));
vi.mock('../climb-video-requests', () => ({ userVideos: phone.posts }));
vi.mock('../video-posts', () => ({
  videoPosts: phone.videoPosts,
  postViews: { onClimb: phone.local, byId: phone.byId },
}));
vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../video-edit/exporter', () => ({ cropTools: () => ({ canCrop: false, canZoom: false }) }));
vi.mock('../use-video-posts', () => ({ videoPostActions: { post: phone.queue } }));

const exported = async (clip: PickedClip) => {
  const clipMs = trimLength(clip.edit);
  return { uri: 'cut-' + clip.uri, edit: editOfCut(clip.edit, clipMs), clipMs, isCut: true, release: phone.release };
};
function setup() {
  const controller = new AbortController();
  const current = vi.fn(() => true);
  const rows = new Map(['a', 'b'].map((id) => [id, video(id)]));
  const update = vi.fn(async () => {});
  const letGo = vi.fn();
  const archive = {
    owner: 'alice',
    current,
    edit: update,
    change: async (ids: string[], apply: (id: string) => Promise<void>) => void (await Promise.all(ids.map(apply))),
    run: async (fn: () => Promise<Attempt[]>) => fn(),
    catalog: {
      byIds: async ([id]: string[]) => [rows.get(id)],
      find: async (id: string) => ({ payload: JSON.stringify(rows.get(id)) }),
    },
    uri: (id: string) => 'source-' + id,
    films: { hold: () => letGo },
  } as unknown as Archive;
  const batch = {
    archive,
    selected: [choice('a'), choice('b')],
    waitForWifi: false,
    generation: 1,
    signal: controller.signal,
    mayFetch: async () => true,
    isMetered: async () => true,
    isLogStillGood: vi.fn(async (_item: SendToPost) => true),
    onQueued: vi.fn(),
    onLogSaved: vi.fn(),
    onSkipped: vi.fn(),
  };
  return { batch, controller, current, rows, update, letGo };
}
beforeEach(() => {
  vi.resetAllMocks();
  phone.posts.mockResolvedValue([]);
  phone.local.mockReturnValue([]);
  phone.byId.mockReturnValue({ uri: 'queue-copy' });
  phone.make.mockImplementation(exported);
  phone.queue.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
});

export { exported, phone, setup };
