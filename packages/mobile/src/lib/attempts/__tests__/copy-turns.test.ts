import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutRequest } from '../../../../modules/video-cut/src';
import { project } from './fixtures';
import { files, here, library, phone } from './linked-archive';
import { linked } from './linked-phone';
import { Paths } from 'expo-file-system';
import { cutVideo } from '../../../../modules/video-cut/src';
import { copyTurns } from '../copy-turns';
import { isPhoneNeeded } from '../scan-rests';

vi.mock('../../../../modules/video-cut/src', () => ({
  cutVideo: vi.fn(),
  VideoCutError: class extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const first = { startMs: 0, endMs: 5400 };
const second = { startMs: 6700, endMs: 12000 };
const reserve = 500 * 1024 * 1024;
const cutter = vi.mocked(cutVideo);
const free = (availableDiskSpace: number) => Object.assign(Paths, { availableDiskSpace });
const temporary = () => [...files.keys()].filter((uri) => uri.startsWith('cache/video-cut/'));
const output = ({ startSeconds, endSeconds }: VideoCutRequest) => {
  const uri = `cache/video-cut/${randomUUID().toUpperCase()}.mp4`;
  files.set(uri, 1234);
  return { uri, seconds: endSeconds - startSeconds, bytes: 1234, width: 720, height: 1280 };
};
beforeEach(() => {
  free(2e9);
  cutter.mockReset().mockImplementation(async (request) => output(request));
});

async function fromPhotos() {
  const original = linked('one');
  here(original);
  const fixture = await phone();
  const { archive } = fixture;
  await archive.links.add([original]);
  const [clip] = await archive.reviewClips();
  const release = vi.fn();
  const video = { uri: 'local-photo', durationMs: clip.durationMs, isCopy: false };
  library.open.mockImplementation(() => ({ opened: Promise.resolve(video), release, onProgress: () => {} }));
  return { ...fixture, clip, release, video };
}

async function fromArchive() {
  const fixture = await phone();
  const uri = 'cache/selected.mp4';
  files.set(uri, 20000);
  const clip = await fixture.archive.importForReview({ uri, durationMs: 12000, width: 720, height: 1280 });
  return { ...fixture, clip };
}

describe('making independent review copies', () => {
  it('makes the check of how videos end rest while it cuts', async () => {
    const { archive, clip } = await fromPhotos();
    const rests: boolean[] = [];
    cutter.mockImplementation(async (request) => {
      rests.push(isPhoneNeeded());
      return output(request);
    });
    await copyTurns(archive, clip, [first, second], new AbortController().signal, () => {});
    expect([...rests, isPhoneNeeded()]).toEqual([true, true, false]);
  });

  it('lets that check go on after a Cancel that the cutter never answers', async () => {
    const { archive, clip } = await fromPhotos();
    cutter.mockReturnValue(new Promise(() => {}));
    const stopping = new AbortController();
    void copyTurns(archive, clip, [first], stopping.signal, () => {});
    await vi.waitFor(() => expect(cutter).toHaveBeenCalled());
    expect(isPhoneNeeded()).toBe(true);
    stopping.abort();
    expect(isPhoneNeeded()).toBe(false);
  });

  it('cuts selected ranges in order, keeping the original and leaving the copies unassigned', async () => {
    const { archive, clip, release, video } = await fromPhotos();
    await archive.updateReview([clip.id], { outcome: 'send', project });
    const signal = new AbortController().signal;
    const copied = vi.fn();
    await copyTurns(archive, clip, [first, second], signal, copied);
    expect(library.open).toHaveBeenCalledExactlyOnceWith('ph://one', { network: false });
    expect(release).toHaveBeenCalledOnce();
    expect(archive.links.isOpen(clip.id)).toBe(false);
    const common = { sourceUri: video.uri, muted: false, maxBytes: 2e9 - reserve };
    expect(cutter.mock.calls).toEqual([
      [{ ...common, startSeconds: 0, endSeconds: 5.4 }, { signal }],
      [{ ...common, startSeconds: 6.7, endSeconds: 12 }, { signal }],
    ]);
    expect(copied.mock.invocationCallOrder[0]).toBeLessThan(cutter.mock.invocationCallOrder[1]);
    const all = await archive.reviewClips();
    expect(all).toHaveLength(3);
    expect(all.find(({ id }) => id === clip.id)).toMatchObject({ project, outcome: 'send', link: 'here' });
    const copies = all.filter(({ id }) => id !== clip.id);
    const base = { project: null, outcome: null, bytes: 1234, width: 720, height: 1280 };
    expect(copies[0]).toMatchObject({ ...base, durationMs: 5400, filmedMs: clip.filmedMs });
    expect(copies[1]).toMatchObject({ ...base, durationMs: 5300, filmedMs: 1_700_000_006_700 });
    expect(copied.mock.calls).toEqual([
      [first, copies[0]],
      [second, copies[1]],
    ]);
    expect(copies.every(({ id, link }) => !link && archive.uri(id))).toBe(true);
    expect(await archive.list(project)).toEqual([]);
    expect(temporary()).toEqual([]);
  });

  it.each([11_950, 12_050, 9000])(
    'copies through the verified end at %i ms and preserves the Photos listing',
    async (openedMs) => {
      const { archive, clip, video, release } = await fromPhotos();
      video.durationMs = openedMs;
      if (openedMs === 9000) {
        Object.assign(video, { slowMotionDurationMs: clip.durationMs });
      }
      const last = { startMs: first.endMs, endMs: openedMs };
      await copyTurns(archive, { ...clip, openedMs }, [first, last], new AbortController().signal, vi.fn());
      expect(cutter.mock.calls[1][0]).toMatchObject({ startSeconds: 5.4, endSeconds: openedMs / 1000 });
      expect(release).toHaveBeenCalledOnce();
      const all = await archive.reviewClips();
      expect(all.find(({ id }) => id === clip.id)).toMatchObject({ durationMs: 12_000, needsConfirmation: true });
      expect(all.at(-1)).toMatchObject({
        filmedMs: 1_700_000_005_400,
        durationMs: openedMs - first.endMs,
        outcome: null,
        needsConfirmation: true,
      });
    },
  );

  it.each([
    [11_950, 11_951],
    [12_050, 12_000],
    [12_051, 12_051],
    [9000, 9000],
    [undefined, 11_998],
  ])('rejects a changed or unverifiable timeline before cutting (%s to %i)', async (openedMs, reopenedMs) => {
    const { archive, clip, video, release } = await fromPhotos();
    video.durationMs = reopenedMs;
    await expect(
      copyTurns(archive, { ...clip, openedMs }, [first], new AbortController().signal, vi.fn()),
    ).rejects.toThrow();
    expect(cutter).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(await archive.reviewClips()).toEqual([clip]);
  });

  it('rejects a selection that fits the listing but overruns the movie', async () => {
    const { archive, clip } = await fromPhotos();
    await expect(
      copyTurns(archive, { ...clip, openedMs: 11_999 }, [second], new AbortController().signal, vi.fn()),
    ).rejects.toMatchObject({ code: 'ERR_RANGE' });
    expect(library.open).not.toHaveBeenCalled();
  });

  it('leaves an undated local movie undated and allows touching ranges', async () => {
    const { archive, clip } = await fromArchive();
    const uri = archive.uri(clip.id);
    const copied = vi.fn();
    await copyTurns(archive, clip, [first, { startMs: 5400, endMs: 6400 }], new AbortController().signal, copied);
    expect(cutter.mock.calls[0][0].sourceUri).toBe(uri);
    expect(archive.uri(clip.id)).toBe(uri);
    expect(copied.mock.calls[1][1]).toMatchObject({ durationMs: 1000, filmedMs: null });
    expect(library.open).not.toHaveBeenCalled();
  });

  it('keeps confirmation private to the split recordings across recovery, edits, filing and discard', async () => {
    const { archive, clip, reopen, db, catalog } = await fromPhotos();
    await archive.updateReview([clip.id], { project, outcome: 'send' });
    const uri = 'cache/unrelated.mp4';
    files.set(uri, 1000);
    const unrelated = await archive.importForReview({ uri, durationMs: 7000, width: 720, height: 1280 });
    const copied = vi.fn();
    await copyTurns(archive, clip, [first, second], new AbortController().signal, copied);
    const [kept, removed] = copied.mock.calls.map(([, copy]) => copy);
    expect(kept.needsConfirmation).toBe(true);
    await archive.updateReview([kept.id], { project, outcome: 'try' });
    // A crash after the file moves but before its ready write gets repaired on the next open.
    db.prepare("UPDATE review SET state='importing' WHERE id=?").run(removed.id);
    await archive.close();
    await catalog.initialize('owner');
    const opened = reopen();
    await opened.recover();
    const review = new Map((await opened.reviewClips()).map((recording) => [recording.id, recording]));
    expect(review.get(clip.id)).toMatchObject({ needsConfirmation: true, project, outcome: 'send' });
    expect(review.get(kept.id)).toMatchObject({ needsConfirmation: true, project, outcome: 'try' });
    expect(review.get(removed.id)).toMatchObject({ needsConfirmation: true, project: null, outcome: null });
    expect(review.get(unrelated.id)).toEqual(unrelated);
    await opened.discardReview(removed.id);
    await opened.finishReview([kept.id]);
    expect(db.prepare('SELECT id FROM review_turns').all()).toEqual([{ id: clip.id }]);
    await opened.updateReview([clip.id], { outcome: null });
    expect((await opened.reviewClips()).find(({ id }) => id === clip.id)).toMatchObject({
      needsConfirmation: true,
      outcome: null,
    });
    await opened.discardReview(clip.id);
    expect(db.prepare('SELECT id FROM review_turns').all()).toEqual([]);
  });

  it('rolls back the whole journal entry if the confirmation marker cannot be written', async () => {
    const { archive, clip, db } = await fromArchive();
    db.exec("CREATE TRIGGER reject_turn BEFORE INSERT ON review_turns BEGIN SELECT RAISE(ABORT,'full'); END;");
    const copied = vi.fn();
    await expect(copyTurns(archive, clip, [first], new AbortController().signal, copied)).rejects.toThrow();
    expect(copied).not.toHaveBeenCalled();
    expect(db.prepare('SELECT id FROM review').all()).toEqual([{ id: clip.id }]);
    expect(await archive.reviewClips()).toEqual([clip]);
    expect(temporary()).toEqual([]);
  });

  it.each(
    [
      [{ startMs: -1, endMs: 5000 }],
      [{ startMs: 0.5, endMs: 10000 }],
      [{ startMs: 0, endMs: NaN }],
      [{ startMs: 0, endMs: 12000 }],
      [first, { startMs: 11000, endMs: 12001 }],
      [first, { startMs: 7000, endMs: 7999 }],
      [first, { startMs: 5399, endMs: 12000 }],
      [second, first],
    ].map((parts) => ({ parts })),
  )('rejects the entire invalid selection $parts before opening', async ({ parts }) => {
    const { archive, clip } = await fromPhotos();
    await expect(copyTurns(archive, clip, parts, new AbortController().signal, vi.fn())).rejects.toMatchObject({
      code: 'ERR_RANGE',
    });
    expect(library.open).not.toHaveBeenCalled();
    expect(cutter).not.toHaveBeenCalled();
  });

  it('skips an empty selection and never opens a cancelled one', async () => {
    const { archive, clip } = await fromPhotos();
    await copyTurns(archive, clip, [], new AbortController().signal, vi.fn());
    await expect(copyTurns(archive, clip, [first], AbortSignal.abort(), vi.fn())).rejects.toThrow();
    expect(library.open).not.toHaveBeenCalled();
  });
});

describe('interruption and changes to the source', () => {
  it.each(['stop', 'relink', 'discard'] as const)(
    'checks for %s while a finished cut waits in the archive queue',
    async (change) => {
      const { archive, clip, release, db } = await fromPhotos();
      const controller = new AbortController();
      const copied = vi.fn();
      const importForReview = archive.importForReview.bind(archive);
      const importingCopy = vi.spyOn(archive, 'importForReview').mockImplementationOnce((...args) => {
        // The export and Photos check succeeded. A job already ahead of the write gets there first.
        const ahead = archive.run(async () => {
          if (change === 'stop') {
            controller.abort();
          } else if (change === 'relink') {
            db.prepare("UPDATE sources SET link='ph://replacement' WHERE id=?").run(clip.id);
          } else {
            db.prepare("UPDATE review SET state='removing' WHERE id=?").run(clip.id);
          }
        });
        const importing = importForReview(...args);
        return ahead.then(() => importing);
      });
      await expect(copyTurns(archive, clip, [first], controller.signal, copied)).rejects.toThrow();
      expect(importingCopy).toHaveBeenCalledOnce();
      expect(copied).not.toHaveBeenCalled();
      expect(db.prepare('SELECT id FROM review').all()).toEqual([{ id: clip.id }]);
      expect(db.prepare('SELECT id FROM review_turns').all()).toEqual([]);
      expect(release).toHaveBeenCalledOnce();
      expect(temporary()).toEqual([]);
    },
  );

  it('checks that the local movie still exists when the archive job runs', async () => {
    const { archive, clip } = await fromArchive();
    const importForReview = archive.importForReview.bind(archive);
    vi.spyOn(archive, 'importForReview').mockImplementationOnce((...args) => {
      const ahead = archive.run(async () => files.delete(archive.movie(clip.id).uri));
      const importing = importForReview(...args);
      return ahead.then(() => importing);
    });
    await expect(copyTurns(archive, clip, [first], new AbortController().signal, vi.fn())).rejects.toMatchObject({
      name: 'VideoChanged',
    });
    expect(temporary()).toEqual([]);
  });

  it('releases a pending Photos opening on Stop', async () => {
    const { archive, clip } = await fromPhotos();
    const controller = new AbortController();
    const release = vi.fn();
    library.open.mockImplementationOnce(() => {
      const opened = new Promise((_, reject) => {
        release.mockImplementation(() => reject(new Error('cancelled')));
      });
      queueMicrotask(() => controller.abort());
      return { opened, release, onProgress: () => {} };
    });
    await expect(copyTurns(archive, clip, [first], controller.signal, vi.fn())).rejects.toThrow();
    expect(release).toHaveBeenCalledOnce();
    expect(cutter).not.toHaveBeenCalled();
  });

  it('keeps completed copies and disposes a file that arrived after Stop', async () => {
    const { archive, clip, release } = await fromPhotos();
    const controller = new AbortController();
    const copied = vi.fn();
    cutter
      .mockImplementationOnce(async (request) => output(request))
      .mockImplementationOnce(async (request) => {
        controller.abort();
        expect(release).not.toHaveBeenCalled();
        return output(request);
      });
    await expect(copyTurns(archive, clip, [first, second], controller.signal, copied)).rejects.toThrow();
    expect(release).toHaveBeenCalledOnce();
    expect(copied).toHaveBeenCalledOnce();
    expect(await archive.reviewClips()).toHaveLength(2);
    expect(temporary()).toEqual([]);
  });

  it('refuses an edited or unverified source before exporting', async () => {
    const { archive, clip, video } = await fromPhotos();
    const signal = new AbortController().signal;
    await expect(
      copyTurns(archive, { ...clip, sourceRevision: undefined }, [first], signal, vi.fn()),
    ).rejects.toThrow();
    video.durationMs += 1000;
    await expect(copyTurns(archive, clip, [first], signal, vi.fn())).rejects.toThrow();
    video.durationMs = clip.durationMs;
    here(linked('one', { edited: true, editedAtMs: 1234 }));
    await expect(copyTurns(archive, clip, [first], signal, vi.fn())).rejects.toThrow();
    expect(cutter).not.toHaveBeenCalled();
  });

  it.each(['edit', 'lost', 'sign out', 'short', 'full', 'moved'] as const)(
    'discards a stale cut on %s',
    async (reason) => {
      const { archive, clip, release, retire } = await fromPhotos();
      const copied = vi.fn();
      cutter.mockImplementationOnce(async (request) => {
        const result = output(request);
        if (reason === 'edit') {
          here(linked('one', { edited: true, editedAtMs: 4567 }));
        }
        if (reason === 'lost') {
          library.videos.clear();
        }
        if (reason === 'sign out') {
          retire();
        }
        if (reason === 'short') {
          result.seconds -= 1;
        }
        if (reason === 'full') {
          free(reserve - 1);
        }
        if (reason === 'moved') {
          await archive.finishReview([clip.id], new Map([[clip.id, { project, outcome: 'try' }]]));
        }
        return result;
      });
      await expect(copyTurns(archive, clip, [first, second], new AbortController().signal, copied)).rejects.toThrow();
      expect(cutter).toHaveBeenCalledOnce();
      expect(copied).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledOnce();
      expect(temporary()).toEqual([]);
    },
  );

  it('rechecks remaining space before the next export', async () => {
    const { archive, clip } = await fromArchive();
    const copied = vi.fn(() => free(reserve));
    await expect(copyTurns(archive, clip, [first, second], new AbortController().signal, copied)).rejects.toMatchObject(
      {
        code: 'ERR_NO_SPACE',
      },
    );
    expect(copied).toHaveBeenCalledOnce();
    expect(cutter).toHaveBeenCalledOnce();
  });

  it('cleans cache when archive import fails and never cleans a source path', async () => {
    const { archive, clip } = await fromArchive();
    const signal = new AbortController().signal;
    vi.spyOn(archive, 'importForReview').mockRejectedValueOnce(new Error('full'));
    await expect(copyTurns(archive, clip, [first], signal, vi.fn())).rejects.toThrow('full');
    expect(temporary()).toEqual([]);
    const uri = archive.movie(clip.id).uri;
    cutter.mockResolvedValueOnce({ uri, seconds: 5.4, width: 720, height: 1280, bytes: 20000 });
    await expect(copyTurns(archive, clip, [first], signal, vi.fn())).rejects.toThrow();
    expect(files.get(uri)).toBe(20000);
  });
});
