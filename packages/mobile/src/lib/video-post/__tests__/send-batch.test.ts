import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit, editOfCut, trimLength } from '@boardsesh/video-edit';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import type { Attempt } from '../../attempts/types';
import { LibraryItem } from '../../attempts/link-version';
import type { Archive } from '../../attempts/use-archive';
import type { PickedClip, ClipToSend } from '../smaller-copy';
import { LogNotSaved } from '../log-not-saved';
import { queueSends, type ApprovedSend } from '../send-batch';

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
/** On a log of its own, which is `log-a` for the video `a`. */
const choice = (id: string, log: Partial<ApprovedSend['log']> = {}): ApprovedSend => {
  const { boardName, climbUuid, climbName, angle, isMirror } = video(id);
  const climb = { boardName, uuid: climbUuid, name: climbName, angle, isMirror };
  const target = { climb, difficulty: null, isHidden: null, sticker: null, caption: '' };
  const uuid = `log-${id}`;
  return {
    attempt: video(id),
    edit: { ...defaultEdit(16000), trim: { startMs: 3000, endMs: 10000 }, muted: true },
    log: {
      uuid,
      newUuid: `new-${id}`,
      form: { status: 'send', tries: 1 },
      audience: 'public',
      privacyRevision: 3,
      isSavedHere: false,
      target,
      settle: vi.fn(async () => ({ uuid, audience: 'public' as const, target })),
      ...log,
    },
  };
};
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
    catalog: { byIds: async ([id]: string[]) => [rows.get(id)] },
    uri: (id: string) => 'source-' + id,
    films: { hold: () => letGo },
  } as unknown as Archive;
  const batch = {
    archive,
    selected: [choice('a'), choice('b')],
    generation: 1,
    signal: controller.signal,
    mayFetch: async () => true,
    isLogGood: vi.fn((_item: ApprovedSend) => true),
    isLogStillGood: vi.fn(async (_item: ApprovedSend) => true),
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
  phone.make.mockImplementation(exported);
  phone.queue.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
});

describe('posting approved edits', () => {
  it('keeps filmed videos from moving to their photos until the last one is cut', async () => {
    const { batch, letGo } = setup();
    phone.make.mockImplementation(async (clip: PickedClip) => {
      expect(letGo).not.toHaveBeenCalled();
      return exported(clip);
    });
    await queueSends(batch);
    expect(phone.make).toHaveBeenCalledTimes(2);
    expect(letGo).toHaveBeenCalledOnce();
    phone.posts.mockRejectedValue(new Error('offline'));
    await expect(queueSends(batch)).rejects.toThrow('offline');
    expect(letGo).toHaveBeenCalledTimes(2);
  });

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
      logUuid: 'log-a',
      isBoundToLog: false,
      clipMs: 7000,
      isCut: true,
      expectedOwner: 'alice',
      edit: expect.objectContaining({ muted: true, trim: { startMs: 0, endMs: 7000 } }),
    });
    expect(update.mock.calls).toEqual([
      ['a', { postId: 'first', tickUuid: 'log-a', sessionId: null, angle: 35, isMirror: true }],
      ['b', { postId: 'second', tickUuid: 'log-b', sessionId: null, angle: 35, isMirror: true }],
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
    expect(batch.onSkipped.mock.calls).toEqual([
      ['a', 'other'],
      ['b', 'other'],
    ]);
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
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'other']]);
  });

  it('records the already queued copy when Stop races a queue write and starts no second copy', async () => {
    const { batch, controller, update } = setup();
    phone.queue.mockReset().mockImplementation(async () => {
      controller.abort();
      return 'sent';
    });
    await queueSends(batch);
    expect(update).toHaveBeenCalledWith('a', expect.objectContaining({ postId: 'sent' }));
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
    libraryItem: new LibraryItem('original'),
    version: version(),
    ...changes,
  });
  function setupLinked() {
    const { batch, controller, rows } = setup();
    rows.set('a', linked());
    const release = vi.fn();
    const openVideo = vi.fn((_id: string, _options: { network: boolean }) => ({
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
      // A new log for a video that stays behind would be one too many.
      expect(batch.selected[0].log.settle).not.toHaveBeenCalled();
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

  it.each(['before', 'opening', 'cutting'])('rejects a same-length replacement %s and continues', async (phase) => {
    const { batch, rows, openVideo, release } = setupLinked();
    const replace = () => rows.set('a', linked({ libraryItem: new LibraryItem('replacement') }));
    if (phase === 'before') {
      replace();
    } else if (phase === 'opening') {
      openVideo.mockImplementationOnce(() => {
        replace();
        return { opened: Promise.resolve({ uri: 'file:///photos/before.mov' }), onProgress: () => {}, release };
      });
    } else {
      phone.make.mockImplementationOnce((clip) => {
        replace();
        return exported(clip);
      });
    }
    const next = linked({ id: 'b', climbUuid: 'climb-b', libraryItem: new LibraryItem('other') });
    rows.set('b', next);
    await queueSends({ ...batch, selected: [...batch.selected, { ...choice('b'), attempt: next }] });
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'changed']]);
    expect(batch.selected[0].log.settle).not.toHaveBeenCalled();
    expect(phone.make).toHaveBeenCalledTimes(phase === 'cutting' ? 2 : 1);
    expect(phone.queue).toHaveBeenCalledOnce();
    expect(phone.queue.mock.calls[0][0].logUuid).toBe('log-b');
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
    expect(batch.selected[0].log.settle).not.toHaveBeenCalled();
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'other']]);
  });

  it('asks once about mobile data, for all the ones in iCloud', async () => {
    const { batch, rows, release, openVideo } = setupLinked();
    const second = linked({ id: 'b', climbUuid: 'climb-b' });
    rows.set('b', second);
    openVideo.mockImplementation((_id, { network }) => ({
      opened: network ? Promise.resolve({ uri: 'file:///cloud.mov' }) : Promise.reject(new VideoLibraryError('cloud')),
      onProgress: () => {},
      release,
    }));
    const mayFetch = vi.fn(async () => true);
    await queueSends({ ...batch, mayFetch, selected: [...batch.selected, { ...choice('b'), attempt: second }] });
    expect(phone.queue).toHaveBeenCalledTimes(2);
    expect(mayFetch).toHaveBeenCalledOnce();
  });

  it('lets go of the video when its log is refused', async () => {
    const { batch, release } = setupLinked();
    const settle = () => Promise.reject(new LogNotSaved('Your log didn’t save.'));
    await queueSends({ ...batch, selected: [{ ...choice('a', { uuid: null, settle }), attempt: linked() }] });
    expect(phone.queue).not.toHaveBeenCalled();
    expect(batch.onSkipped.mock.calls).toEqual([['a', { words: 'Your log didn’t save.' }]]);
    expect(release).toHaveBeenCalled();
  });

  it('skips one that does not open, and lets go of it when they stop', async () => {
    const { batch, openVideo, controller, release } = setupLinked();
    openVideo.mockReturnValueOnce({ opened: Promise.reject(new Error('offline')), onProgress: () => {}, release });
    await queueSends(batch);
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'other']]);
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

describe('the log of each video', () => {
  const posted = () => phone.queue.mock.calls.map(([{ logUuid, isBoundToLog }]) => [logUuid, isBoundToLog]);

  it('is its own, for its own people, and gives the climb the way it was up for that log', async () => {
    const { batch, update } = setup();
    const { target } = choice('b').log;
    const steep = { ...target, climb: { ...target.climb, angle: 55, isMirror: false } };
    const settle = async () => ({ uuid: 'other', audience: 'only_me' as const, target: steep });
    await queueSends({
      ...batch,
      selected: [choice('a'), choice('b', { uuid: 'other', audience: 'only_me', settle })],
    });
    expect(posted()).toEqual([
      ['log-a', false],
      ['other', true],
    ]);
    expect(phone.queue.mock.calls[1][0].climb).toMatchObject({ uuid: 'climb-b', angle: 55, isMirror: false });
    expect(update).toHaveBeenLastCalledWith('b', expect.objectContaining({ tickUuid: 'other', angle: 55 }));
  });

  it('only goes to a server that knows logs when nobody knows who can see it', async () => {
    const { batch } = setup();
    await queueSends({ ...batch, selected: [choice('a', { audience: 'unknown' })] });
    expect(posted()).toEqual([['log-a', true]]);
  });

  it.each([null, 'temp-1'])('is never left open: %s posts nothing, and the next one goes on', async (uuid) => {
    const { batch } = setup();
    const { target } = choice('a').log;
    const settle = async () => ({ uuid, audience: 'public' as const, target });
    await queueSends({ ...batch, selected: [choice('a', { uuid, settle }), choice('b')] });
    expect([posted(), batch.onSkipped.mock.calls]).toEqual([[['log-b', false]], [['a', 'other']]]);
  });

  it('keeps only its own video back when it is refused, and says why', async () => {
    const { batch } = setup();
    const settle = () => Promise.reject(new LogNotSaved('Your log didn’t save.'));
    await queueSends({ ...batch, selected: [choice('a', { uuid: null, settle }), choice('b')] });
    expect(posted()).toEqual([['log-b', false]]);
    expect(batch.onSkipped.mock.calls).toEqual([['a', { words: 'Your log didn’t save.' }]]);
    expect(batch.onLogSaved).not.toHaveBeenCalled();
  });

  it('stays when they stop while it is being saved, and then no video goes up', async () => {
    const { batch, controller } = setup();
    const { target } = choice('a').log;
    const settle = async () => {
      controller.abort();
      return { uuid: 'log-a', audience: 'public' as const, target };
    };
    await queueSends({ ...batch, selected: [choice('a', { uuid: null, settle }), choice('b')] });
    expect(phone.queue).not.toHaveBeenCalled();
    expect(batch.onLogSaved).toHaveBeenCalledOnce();
  });

  it('is told about when it was saved and the video failed, so a second try makes no other', async () => {
    const { batch } = setup();
    phone.queue.mockReset().mockRejectedValue(new Error('disk'));
    await queueSends({ ...batch, selected: [choice('a', { uuid: null }), choice('b')] });
    expect(batch.onLogSaved.mock.calls).toEqual([['a', expect.objectContaining({ uuid: 'log-a' })]]);
    expect(batch.onSkipped.mock.calls).toEqual([
      ['a', 'other'],
      ['b', 'other'],
    ]);
  });

  it.each(['before', 'while', 'after'])('has to be good still: gone %s its video is made', async (when) => {
    const { batch } = setup();
    const first = choice('a');
    if (when === 'while') {
      batch.isLogStillGood.mockImplementation(async ({ attempt }) => {
        expect(phone.make.mock.lastCall?.[0].uri).toBe('source-' + attempt.id);
        return attempt.id === 'b';
      });
    } else {
      const isGoodUntilAsked = () => when === 'after' && !batch.isLogStillGood.mock.calls.length;
      batch.isLogGood.mockImplementation(({ attempt }) => attempt.id === 'b' || isGoodUntilAsked());
    }
    await queueSends({ ...batch, selected: [first, choice('b')] });
    expect([posted(), batch.onSkipped.mock.calls]).toEqual([[['log-b', false]], [['a', 'other']]]);
    expect(first.log.settle).not.toHaveBeenCalled();
    expect(phone.make).toHaveBeenCalledTimes(when === 'before' ? 1 : 2);
  });

  it('is looked up before the video is, which can be filed under another one while the server answers', async () => {
    const { batch, rows } = setup();
    batch.isLogStillGood.mockImplementation(async ({ attempt: { id } }) => {
      rows.set(id, { ...video(id), tickUuid: 'elsewhere' });
      return true;
    });
    await queueSends({ ...batch, selected: [choice('a')] });
    expect(phone.queue).not.toHaveBeenCalled();
  });

  it.each([
    ['another log', 'elsewhere', 0],
    ['the log they approved', 'log-a', 1],
  ])('was approved, so a video that is filed under %s meanwhile is posted %#', async (_what, tickUuid, times) => {
    const { batch, rows } = setup();
    rows.set('a', { ...video('a'), tickUuid });
    await queueSends({ ...batch, selected: [choice('a')] });
    expect(phone.queue).toHaveBeenCalledTimes(times);
  });
});

it.each(['on its way', 'live', 'on the server', 'marked on this phone'])(
  'never posts a video again that was posted by itself: %s',
  async (where) => {
    const { batch, rows } = setup();
    if (where === 'on the server') {
      phone.posts.mockResolvedValue([{ ...video('a'), state: 'READY', isMine: true }]);
    } else if (where === 'marked on this phone') {
      rows.set('a', { ...video('a'), postId: 'single' });
    } else {
      const kind = where === 'live' ? 'live' : 'uploading';
      phone.local.mockImplementation((_board, climb) => (climb === 'climb-a' ? [{ status: { kind } }] : []));
    }
    await queueSends(batch);
    expect(phone.queue.mock.calls.map(([{ logUuid }]) => logUuid)).toEqual(['log-b']);
    expect(batch.selected[0].log.settle).not.toHaveBeenCalled();
  },
);
