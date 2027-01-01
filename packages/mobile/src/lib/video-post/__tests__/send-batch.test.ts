import { describe, expect, it, vi } from 'vitest';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import type { Attempt } from '../../attempts/types';
import { LibraryItem } from '../../attempts/link-version';
import type { PickedClip } from '../smaller-copy';
import { LogNotSaved } from '../log-not-saved';
import { choice, video } from './approved-send';
import { exported, phone, setup } from './send-batch-harness';
import { queueSends } from '../send-batch';

describe('posting approved edits', () => {
  it.each(['', 'Unknown Climb'])('still posts one that was called "%s" and got its name since', async (climbName) => {
    const { batch, rows } = setup();
    const [nameless, named] = batch.selected;
    batch.selected = [{ ...nameless, attempt: { ...nameless.attempt, climbName } }, named];
    rows.set('b', { ...named.attempt, climbName: 'Another name' });
    await queueSends(batch);
    expect(batch.onQueued.mock.calls.map(([{ attempt }]) => attempt.id)).toEqual(['a']);
    expect(batch.onSkipped.mock.calls).toEqual([['b', 'other']]);
  });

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
      wallSizeId: null,
      logUuid: 'log-a',
      isBoundToLog: false,
      clipMs: 7000,
      isCut: true,
      expectedOwner: 'alice',
      attempt: { id: 'a' },
      waitForWifi: false,
      edit: expect.objectContaining({ muted: true, trim: { startMs: 0, endMs: 7000 } }),
    });
    expect(update.mock.calls).toEqual([
      ['a', { postId: 'first', tickUuid: 'log-a', sessionId: null, angle: 35, isMirror: true }],
      ['b', { postId: 'second', tickUuid: 'log-b', sessionId: null, angle: 35, isMirror: true }],
    ]);
    expect(phone.release).toHaveBeenCalledTimes(2);
    expect(batch.onQueued).toHaveBeenCalledTimes(2);
  });

  it('says how big the wall was instead of a board, with each video its own', async () => {
    const { batch } = setup();
    const [first, second] = batch.selected;
    batch.selected = [{ ...first, wallSize: { id: 25, label: '10×12' } }, second];
    await queueSends(batch);
    expect(phone.queue.mock.calls.map(([sent]) => [sent.boardUuid, sent.wallSizeId])).toEqual([
      [null, 25],
      [null, null],
    ]);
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

  it('marks nothing as posted when it is taken back during the queue write, and starts no second copy', async () => {
    const { batch, controller, update } = setup();
    phone.queue.mockReset().mockImplementation(async () => {
      controller.abort();
      return 'sent';
    });
    await queueSends(batch);
    expect(update).not.toHaveBeenCalled();
    expect(batch.onQueued).not.toHaveBeenCalled();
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
    const openVideo = vi.fn((id: string, _options: { network: boolean }) => ({
      opened: Promise.resolve({ uri: `file:///photos/${id}.mov` }),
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

  it.each(['before', 'opening', 'cutting', 'rechecking the log'])(
    'rejects a same-length replacement %s and continues',
    async (phase) => {
      const { batch, rows, openVideo, release } = setupLinked();
      const replace = () => rows.set('a', linked({ libraryItem: new LibraryItem('replacement') }));
      if (phase === 'before') {
        replace();
      } else if (phase === 'opening') {
        openVideo.mockImplementationOnce(() => {
          replace();
          return { opened: Promise.resolve({ uri: 'file:///photos/before.mov' }), onProgress: () => {}, release };
        });
      } else if (phase === 'rechecking the log') {
        batch.isLogStillGood.mockImplementationOnce(async () => {
          replace();
          return true;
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
      expect(phone.make).toHaveBeenCalledTimes(phase === 'opening' || phase === 'before' ? 1 : 2);
      expect(phone.queue).toHaveBeenCalledOnce();
      expect(phone.queue.mock.calls[0][0]).toMatchObject({ logUuid: 'log-b', uri: 'cut-file:///photos/b.mov' });
    },
  );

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

  it('never fetches an unapproved replacement if Photos changes a clip during a Wi-Fi download', async () => {
    const { batch, rows, openVideo, release } = setupLinked();
    let onWifi = true;
    openVideo.mockImplementation((_id, { network }) => {
      if (network) {
        rows.set('a', linked({ libraryItem: new LibraryItem('replacement') }));
        onWifi = false;
      }
      return {
        opened: network
          ? Promise.resolve({ uri: 'file:///cloud.mov' })
          : Promise.reject(new VideoLibraryError('cloud')),
        onProgress: () => {},
        release,
      };
    });
    await queueSends({ ...batch, waitForWifi: true, mayFetch: async () => onWifi });
    expect(openVideo.mock.calls.map(([, { network }]) => network)).toEqual([false, true]);
    expect(phone.make).not.toHaveBeenCalled();
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'changed']]);
  });

  it('checks download permission for each iCloud clip in case Wi-Fi dropped', async () => {
    const { batch, rows, release, openVideo } = setupLinked();
    const second = linked({ id: 'b', climbUuid: 'climb-b' });
    rows.set('b', second);
    openVideo.mockImplementation((_id, { network }) => ({
      opened: network ? Promise.resolve({ uri: 'file:///cloud.mov' }) : Promise.reject(new VideoLibraryError('cloud')),
      onProgress: () => {},
      release,
    }));
    const mayFetch = vi.fn(async () => false).mockResolvedValueOnce(true);
    await queueSends({ ...batch, mayFetch, selected: [...batch.selected, { ...choice('b'), attempt: second }] });
    expect(phone.queue).toHaveBeenCalledOnce();
    expect(mayFetch).toHaveBeenCalledTimes(2);
    expect(openVideo).not.toHaveBeenCalledWith('b', { network: true });
  });

  it('lets go of the video when its log is refused', async () => {
    const { batch, release } = setupLinked();
    const settle = () => Promise.reject(new LogNotSaved('Your log didn’t save.'));
    await queueSends({ ...batch, selected: [{ ...choice('a', { uuid: null, settle }), attempt: linked() }] });
    expect(phone.queue).not.toHaveBeenCalled();
    expect(batch.onSkipped.mock.calls).toEqual([['a', { words: 'Your log didn’t save.' }]]);
    expect(release).toHaveBeenCalled();
  });

  it('keeps the saved log and releases the cut if Photos changed while saving', async () => {
    const { batch, rows, release } = setupLinked();
    const { log } = choice('a', { uuid: null });
    const save = log.settle;
    log.settle = async (boardUuid) => {
      rows.set('a', linked({ libraryItem: new LibraryItem('replacement') }));
      return save(boardUuid);
    };
    await queueSends({ ...batch, selected: [{ ...batch.selected[0], log }] });
    expect(batch.onLogSaved).toHaveBeenCalledExactlyOnceWith('a', expect.objectContaining({ uuid: 'log-a' }));
    expect(batch.onSkipped.mock.calls).toEqual([['a', 'changed']]);
    expect(phone.queue).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(phone.release).toHaveBeenCalledOnce();
  });

  it('honours Stop while checking Photos again after saving the log', async () => {
    const { batch, controller, certain, release } = setupLinked();
    batch.onLogSaved.mockImplementation(() => {
      certain.mockImplementationOnce(async () => {
        controller.abort();
        return linked();
      });
    });
    const { log } = choice('a', { uuid: null });
    await queueSends({ ...batch, selected: [{ ...batch.selected[0], log }] });
    expect(controller.signal.aborted).toBe(true);
    expect(phone.queue).not.toHaveBeenCalled();
    expect(batch.onSkipped).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(phone.release).toHaveBeenCalledOnce();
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
