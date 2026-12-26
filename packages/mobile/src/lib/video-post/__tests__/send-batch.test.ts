import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit, editOfCut, trimLength } from '@boardsesh/video-edit';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';
import type { PickedClip, ClipToSend } from '../smaller-copy';
import { queueSends } from '../send-batch';

const phone = vi.hoisted(() => ({
  posts: vi.fn(),
  queue: vi.fn(),
  local: vi.fn(),
  make: vi.fn<(clip: PickedClip) => Promise<ClipToSend | null>>(),
  release: vi.fn(),
}));
vi.mock('../phone-copy', () => ({ makeSmallerCopyHere: phone.make }));
vi.mock('../climb-video-requests', () => ({ userVideos: phone.posts }));
vi.mock('../video-posts', () => ({ postViews: { onClimb: phone.local, byId: () => ({ uri: 'queue-copy' }) } }));
vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../use-video-posts', () => ({ videoPostActions: { post: phone.queue } }));

function video(id: string): Attempt {
  return {
    id,
    boardName: 'kilter',
    layoutId: 1,
    climbUuid: 'climb-' + id,
    climbName: 'Mountain',
    angle: 35,
    isMirror: true,
    tickUuid: null,
    sessionId: null,
    recordedAt: 5000,
    attemptNumber: 2,
    outcome: 'send',
    durationMs: 16000,
    bytes: 4000,
    width: 720,
    height: 1280,
    startMs: 3000,
    endMs: 10000,
    coverMs: 5100,
    local: true,
    cloud: false,
    postId: null,
  };
}
const choice = (id: string) => ({
  attempt: video(id),
  edit: { ...defaultEdit(16000), trim: { startMs: 3000, endMs: 10000 }, muted: true },
});
const exported = async (clip: PickedClip) => {
  const clipMs = trimLength(clip.edit);
  return { uri: 'cut-' + clip.uri, edit: editOfCut(clip.edit, clipMs), clipMs, isCut: true, release: phone.release };
};
function setup() {
  const controller = new AbortController();
  const current = vi.fn(() => true);
  const rows = new Map(['a', 'b'].map((id) => [id, video(id)]));
  const update = vi.fn(async () => {});
  const archive = {
    owner: 'alice',
    current,
    update,
    run: async (fn: () => Promise<Attempt[]>) => fn(),
    catalog: { byIds: async ([id]: string[]) => [rows.get(id)] },
    uri: (id: string) => 'source-' + id,
  } as unknown as Archive;
  const batch = {
    archive,
    selected: [choice('a'), choice('b')],
    generation: 1,
    signal: controller.signal,
    onQueued: vi.fn(),
    onSkipped: vi.fn(),
  };
  return { batch, controller, current, rows, update };
}
beforeEach(() => {
  vi.resetAllMocks();
  phone.posts.mockResolvedValue([]);
  phone.local.mockReturnValue([]);
  phone.make.mockImplementation(exported);
  phone.queue.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
});

describe('posting approved edits', () => {
  it('queues independent exports serially with the exact climb, trim, owner and sound', async () => {
    const { batch, update } = setup();
    const gate = Promise.withResolvers<string>();
    phone.queue.mockReset().mockReturnValueOnce(gate.promise).mockResolvedValueOnce('second');
    const flight = queueSends(batch);
    await vi.waitFor(() => expect(phone.queue).toHaveBeenCalledTimes(1));
    expect(phone.make).toHaveBeenCalledTimes(1);
    expect(phone.release).not.toHaveBeenCalled();
    gate.resolve('first');
    await flight;
    expect(phone.make.mock.calls[0][0]).toMatchObject({
      uri: 'source-a',
      requireCut: true,
      edit: { muted: true, trim: { startMs: 3000, endMs: 10000 } },
    });
    expect(phone.queue.mock.calls[0][0]).toEqual({
      uri: 'cut-source-a',
      climb: { boardName: 'kilter', uuid: 'climb-a', name: 'Mountain', angle: 35, isMirror: true },
      boardUuid: null,
      clipMs: 7000,
      isCut: true,
      expectedOwner: 'alice',
      edit: expect.objectContaining({ muted: true, trim: { startMs: 0, endMs: 7000 } }),
    });
    expect(update.mock.calls).toEqual([
      ['a', { postId: 'first' }],
      ['b', { postId: 'second' }],
    ]);
    expect(phone.release).toHaveBeenCalledTimes(2);
    expect(batch.onQueued).toHaveBeenCalledTimes(2);
  });

  it.each(['cancel', 'sign out', 'new climb', 'trim change', 'moved to queue', 'untrimmed'] as const)(
    'rechecks after export on %s',
    async (cause) => {
      const { batch, controller, current, rows } = setup();
      phone.make.mockImplementationOnce(async (clip) => {
        const copy = await exported(clip);
        if (cause === 'cancel') {
          controller.abort();
        }
        if (cause === 'sign out') {
          current.mockReturnValue(false);
        }
        if (cause === 'new climb') {
          rows.set('a', { ...video('a'), climbUuid: 'other' });
        }
        if (cause === 'trim change') {
          rows.set('a', { ...video('a'), startMs: 4000 });
        }
        if (cause === 'moved to queue') {
          phone.local.mockReturnValue([{ status: { kind: 'queued' } }]);
        }
        if (cause === 'untrimmed') {
          return { ...copy, uri: clip.uri, isCut: false };
        }
        return copy;
      });
      await queueSends({ ...batch, selected: [choice('a')] });
      expect(phone.queue).not.toHaveBeenCalled();
      expect(phone.release).toHaveBeenCalledTimes(cause === 'untrimmed' ? 0 : 1);
    },
  );

  it('checks all pages and excludes pending and missing clips safely', async () => {
    const { batch, rows } = setup();
    phone.posts.mockResolvedValueOnce(Array.from({ length: 100 }, () => ({ isMine: false }))).mockResolvedValueOnce([
      { ...video('a'), state: 'PROCESSING', isMine: true },
      { ...video('b'), state: 'REMOVED', isMine: true },
    ]);
    rows.delete('b');
    await queueSends(batch);
    expect(phone.posts.mock.calls).toEqual([
      ['alice', 100, 0],
      ['alice', 100, 100],
    ]);
    expect(phone.make).not.toHaveBeenCalled();
    expect(batch.onSkipped.mock.calls).toEqual([['a'], ['b']]);
  });

  it('never starts a cut if the hosted lookup failed', async () => {
    const { batch } = setup();
    phone.posts.mockRejectedValueOnce(new Error('offline'));
    await expect(queueSends(batch)).rejects.toThrow('offline');
    expect(phone.make).not.toHaveBeenCalled();
  });

  it('rejects two videos of one climb even at different angles', async () => {
    const { batch } = setup();
    batch.selected[1].attempt.climbUuid = 'climb-a';
    batch.selected[1].attempt.angle = 42;
    await expect(queueSends(batch)).rejects.toThrow('Duplicate selection');
    expect(phone.posts).not.toHaveBeenCalled();
  });

  it('continues after an export fails and never substitutes the original', async () => {
    const { batch } = setup();
    phone.make.mockRejectedValueOnce(new Error('out of space'));
    await queueSends(batch);
    expect(phone.queue).toHaveBeenCalledTimes(1);
    expect(phone.queue.mock.calls[0][0].uri).toBe('cut-source-b');
    expect(batch.onSkipped.mock.calls).toEqual([['a']]);
  });

  it('records the already queued copy when Stop races a queue write and starts no second copy', async () => {
    const { batch, controller, update } = setup();
    phone.queue.mockReset().mockImplementation(async () => {
      controller.abort();
      return 'sent';
    });
    await queueSends(batch);
    expect(update).toHaveBeenCalledWith('a', { postId: 'sent' });
    expect(phone.make).toHaveBeenCalledTimes(1);
  });
});

describe('posting sends that stay in their own photos', () => {
  const version = (edited = false) =>
    JSON.stringify({ durationMs: 16000, width: 720, height: 1280, edited, editedAtMs: null, bytes: null });
  const linked = (changes: Partial<Attempt> = {}): Attempt => ({
    ...video('a'),
    bytes: 1,
    link: 'here',
    version: version(),
    ...changes,
  });
  function setupLinked() {
    const { batch, controller, rows } = setup();
    rows.set('a', linked());
    const release = vi.fn();
    const openVideo = vi.fn(() => ({
      opened: Promise.resolve({ uri: 'file:///photos/a.mov' }),
      onProgress: () => {},
      release,
    }));
    const latest = async (id: string) => rows.get(id);
    const certain = vi.fn(latest);
    const archive = Object.assign(batch.archive, { uri: () => null, openVideo, links: { certain, latest } });
    const selected = [{ ...choice('a'), attempt: linked() }];
    return { batch: { ...batch, archive, selected }, controller, rows, release, openVideo, certain };
  }

  it('cuts straight from the video, knows how large it is and closes it afterwards', async () => {
    const { batch, release, openVideo } = setupLinked();
    phone.make.mockImplementationOnce(async (clip) => {
      expect(release).not.toHaveBeenCalled();
      return exported(clip);
    });
    await queueSends(batch);
    expect(openVideo).toHaveBeenCalledExactlyOnceWith('a', { network: false });
    expect(phone.make.mock.calls[0][0]).toMatchObject({ uri: 'file:///photos/a.mov', bytes: 48_000_000 });
    expect(phone.queue).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalled();
  });

  it.each(['while it waited', 'during the cut', 'and the cut failed'])(
    'stops with the reason when they edited it %s',
    async (when) => {
      const { batch, rows } = setupLinked();
      const edit = () => rows.set('a', linked({ version: version(true) }));
      if (when === 'while it waited') {
        edit();
      } else {
        phone.make.mockImplementationOnce(async (clip) => {
          edit();
          if (when === 'and the cut failed') {
            throw new Error('gone');
          }
          return exported(clip);
        });
      }
      await queueSends(batch);
      expect(phone.queue).not.toHaveBeenCalled();
      expect(batch.onSkipped.mock.calls).toEqual([['a', 'changed']]);
      expect(phone.make).toHaveBeenCalledTimes(when === 'while it waited' ? 0 : 1);
    },
  );

  it('still posts the cut when the video was deleted from their photos after it', async () => {
    const { batch, rows } = setupLinked();
    phone.make.mockImplementationOnce(async (clip) => {
      rows.set('a', linked({ link: 'gone', local: false }));
      return exported(clip);
    });
    await queueSends(batch);
    expect(phone.queue).toHaveBeenCalledOnce();
    expect(batch.onSkipped).not.toHaveBeenCalled();
  });

  it('does not post when the phone can not say whether the video changed during the cut', async () => {
    const { batch, certain } = setupLinked();
    phone.make.mockImplementationOnce(async (clip) => {
      certain.mockRejectedValue(new Error('unreadable'));
      return exported(clip);
    });
    await queueSends(batch);
    expect(phone.queue).not.toHaveBeenCalled();
    expect(phone.release).toHaveBeenCalledOnce();
    expect(batch.onSkipped.mock.calls).toEqual([['a']]);
  });

  it('skips one that does not open, and lets go of it when they stop', async () => {
    const { batch, openVideo, controller, release } = setupLinked();
    openVideo.mockReturnValueOnce({ opened: Promise.reject(new Error('offline')), onProgress: () => {}, release });
    await queueSends(batch);
    expect(batch.onSkipped.mock.calls).toEqual([['a']]);
    release.mockClear();
    const opened = Promise.withResolvers<{ uri: string }>();
    openVideo.mockReturnValueOnce({ opened: opened.promise, onProgress: () => {}, release });
    const flight = queueSends(batch);
    await vi.waitFor(() => expect(openVideo).toHaveBeenCalledTimes(2));
    controller.abort();
    expect(release).toHaveBeenCalled();
    opened.reject(new Error('cancelled'));
    await flight;
    expect(phone.make).not.toHaveBeenCalled();
  });
});
