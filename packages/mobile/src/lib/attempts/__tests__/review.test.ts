import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendDraft } from '../../../components/video-post/send-draft';
import { reelPlan } from '../../video-post/reel-plan';
import { makeSmallerCopy } from '../../video-post/smaller-copy';
import { acceptedReadings, readClips, reviewEnding } from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';
import { fixture, project, testCatalog } from './fixtures';

const { files, disk } = vi.hoisted(() => ({
  files: new Map<string, number>(),
  disk: { cache: { uri: 'cache/' }, availableDiskSpace: 2_000_000_000 },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get size() {
      return files.get(this.uri) ?? 0;
    }
    get exists() {
      return files.has(this.uri);
    }
    async copy(destination: { uri: string }) {
      files.set(destination.uri, this.size);
    }
    async move(destination: { uri: string }) {
      await this.copy(destination);
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    delete() {
      files.delete(this.uri);
    }
  },
  Paths: disk,
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));
import { Archive } from '../archive';
import { pendingUploads, restoreManifest } from '../manifests';

const video = { uri: 'camera-roll/private-file', durationMs: 12000, width: 720, height: 1280 };
const bytes = 4096;
const when = 1_700_000_000_000;

async function phone() {
  const { db, catalog } = await testCatalog();
  let current = true;
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => current,
    async () => db.close(),
  );
  return {
    db,
    archive,
    catalog,
    retire: () => {
      current = false;
    },
  };
}

beforeEach(() => {
  disk.availableDiskSpace = 2_000_000_000;
  files.clear();
  files.set(video.uri, bytes);
});

describe('Bulk import inbox', () => {
  it('knows a video it has, waiting or saved, and takes one back whose file is gone', async () => {
    const { archive } = await phone();
    const take = { ...video, recordedAt: when };
    expect(await archive.findRecording(take)).toBe(null);
    const { id } = await archive.importForReview(take);
    expect(await archive.findRecording(take)).toBe(id);
    expect(await archive.findRecording({ ...take, recordedAt: when + 1000 })).toBe(null);
    expect(await archive.findRecording(video)).toBe(null);
    await archive.updateReview([id], { project, outcome: 'try' });
    await archive.finishReview([id]);
    expect(await archive.findRecording(take)).toBe(id);
    files.delete(archive.movie(id).uri);
    expect(await archive.findRecording(take)).toBe(null);
  });

  it('retains one movie per picker copy and orders by filming time, with unknown times last', async () => {
    const { archive, db, catalog } = await phone();
    files.set('cache/selected', bytes);
    const unknown = await archive.importForReview({ ...video, uri: 'cache/selected' });
    const later = await archive.importForReview({ ...video, recordedAt: when + 1 });
    const earlier = await archive.importForReview({ ...video, recordedAt: when });
    const tied = await archive.importForReview({ ...video, recordedAt: when });
    expect(unknown).toMatchObject({ filmedMs: null, project: null, outcome: null });
    expect(await archive.reviewClips()).toEqual([earlier, tied, later, unknown]);
    expect(await archive.reviewSummary()).toEqual({ count: 4, bytes: bytes * 4 });
    expect(files.has('cache/selected')).toBe(false);
    expect(files.has(video.uri)).toBe(true);
    expect(files.size).toBe(5);
    expect(JSON.stringify(db.prepare('SELECT * FROM review').all())).not.toContain('private-file');
    expect(await archive.usage()).toEqual([]);
    expect(await pendingUploads(catalog)).toEqual([]);
    await archive.close();
  });

  it('files ten attempts on one tick with individual results, stable IDs, and no new movie copies', async () => {
    const { archive, catalog } = await phone();
    const clips = await Promise.all(
      Array.from({ length: 10 }, (_, index) => archive.importForReview({ ...video, recordedAt: when + index })),
    );
    const ids = clips.map(({ id }) => id);
    const paths = ids.map((id) => archive.uri(id));
    const target = { ...project, tickUuid: 'local-tick' };
    await archive.updateReview(ids, { project: target });
    await archive.updateReview(ids.slice(0, 9), { outcome: 'try' });
    await archive.updateReview([ids[9]], { outcome: 'send' });
    await catalog.initialize('owner');
    await archive.recover();
    expect(await pendingUploads(catalog)).toEqual([]);
    expect(await archive.list(target)).toEqual([]);
    await archive.finishReview([...ids, ids[9]]);
    expect(await archive.reviewSummary()).toEqual({ count: 0, bytes: 0 });
    const attempts = (await archive.list(target)).reverse();
    expect(attempts.map(({ id }) => id)).toEqual(ids);
    expect(attempts[9]).toMatchObject({ outcome: 'send', attemptNumber: 10, tickUuid: 'local-tick' });
    expect(attempts[0]).toMatchObject({ outcome: 'try', attemptNumber: 1, recordedAt: when });
    expect(await archive.filedOutcomes()).toEqual(
      new Map([['local-tick', { send: attempts[9].recordedAt, firstSend: attempts[9].recordedAt, hasTry: true }]]),
    );
    expect(files.size).toBe(11);
    expect(ids.map((id) => archive.uri(id))).toEqual(paths);
    expect(await pendingUploads(catalog)).toHaveLength(10);
    await expect(archive.discardReview(ids[0])).rejects.toThrow();
    expect(archive.uri(ids[0])).toBe(paths[0]);
    await archive.close();
  });

  it('knows of every take of a log that is filed, also from before the inbox and without a filming time', async () => {
    const { archive } = await phone();
    const file = async (tickUuid: string, outcome: 'try' | 'send', recordedAt?: number) => {
      const { id } = await archive.importForReview({ ...video, recordedAt });
      await archive.updateReview([id], { project: { ...project, tickUuid }, outcome });
      await archive.finishReview([id]);
    };
    await file('tried', 'try', when);
    await file('undated', 'send');
    await file('twice', 'send', when);
    await file('twice', 'send', when + 9000);
    await archive.importForReview({ ...video, recordedAt: when + 10_000 });
    const filed = await archive.filedOutcomes();
    expect(filed.get('tried')).toEqual({ hasTry: true });
    expect(filed.get('undated')).toMatchObject({ firstSend: 0 });
    expect(filed.get('twice')).toEqual({ send: when + 9000, firstSend: when });
    await archive.close();
  });

  it.each([0, 1, 15_000, 20_000])('keeps the inbox unanswered after saving an attempt %i ms later', async (gap) => {
    const { archive, catalog } = await phone();
    const target = { ...project, tickUuid: 'tick' };
    const original = await archive.importForReview({ ...video, recordedAt: when + gap });
    const edit = await archive.importForReview({ ...video, recordedAt: when, durationMs: 9000 });
    await archive.updateReview([original.id, edit.id], { project: target });
    await archive.updateReview([original.id], { outcome: 'try' });
    await archive.finishReview([original.id]);
    await catalog.initialize('owner');
    await archive.recover();
    const pending = await archive.reviewClips();
    expect(pending.map(({ id }) => id)).toEqual([edit.id]);
    const saved = await archive.filedOutcomes();
    for (const status of ['send', 'flash'] as const) {
      const logs = new Map([['tick', { status, at: when + 20_000 }]]);
      const outcomes = suggestOutcomes(pending, new Map(), logs, saved);
      expect(acceptedReadings(readClips(pending, new Map(), outcomes)).size).toBe(0);
      const newer = { ...pending[0], filmedMs: when + gap + 1 };
      const newerLogs = new Map([['tick', { status, at: when + gap + 20_000 }]]);
      expect(suggestOutcomes([newer], new Map(), newerLogs, saved).get(edit.id)?.outcome).toBe('send');
    }
    await archive.updateReview([edit.id], { outcome: 'send' });
    await archive.finishReview([edit.id]);
    expect(await archive.list(target)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: original.id, outcome: 'try' }),
        expect.objectContaining({ id: edit.id, outcome: 'send' }),
      ]),
    );
    await archive.close();
  });

  it('persists labels without a climb and lets a climber undo an assignment before filing', async () => {
    const { archive, catalog } = await phone();
    const first = await archive.importForReview(video);
    const second = await archive.importForReview(video);
    await archive.updateReview([first.id], { outcome: 'try' });
    await archive.updateReview([second.id], { outcome: 'send' });
    await archive.updateReview([first.id, second.id], { project });
    await archive.updateReview([second.id], { project: null });
    await catalog.initialize('owner');
    await archive.recover();
    expect(await archive.reviewClips()).toMatchObject([
      { id: first.id, outcome: 'try', project },
      { id: second.id, outcome: 'send', project: null },
    ]);
    await archive.finishReview([first.id]);
    expect(await archive.list(project)).toMatchObject([{ recordedAt: first.addedAt }]);
    expect(await archive.reviewClips()).toMatchObject([{ id: second.id, filmedMs: null }]);
    await archive.discardReview(second.id);
    expect(await archive.reviewClips()).toEqual([]);
    expect(files.has(video.uri)).toBe(true);
    expect(archive.uri(second.id)).toBeNull();
    await archive.close();
  });

  it('files only accepted trims with the result, preserves original media and rolls the whole batch back on failure', async () => {
    const { archive } = await phone();
    const first = await archive.importForReview(video);
    const second = await archive.importForReview(video);
    const original = archive.uri(second.id);
    const trim = { startMs: 1000, endMs: 9000 };
    const accepted = new Map([
      [first.id, { project, outcome: 'try' as const }],
      [second.id, { project, outcome: 'send' as const, trim }],
    ]);
    await expect(archive.finishReview([first.id, second.id, fixture().id], accepted)).rejects.toThrow();
    expect(await archive.reviewClips()).toEqual([first, second]);
    await archive.finishReview([first.id, second.id], accepted);
    expect(await archive.reviewClips()).toEqual([]);
    const filed = new Map((await archive.list(project)).map((item) => [item.id, item]));
    expect(filed.get(first.id)).toMatchObject({ outcome: 'try', startMs: 0, endMs: video.durationMs, coverMs: 0 });
    expect(filed.get(second.id)).toMatchObject({
      ...trim,
      outcome: 'send',
      coverMs: 5000,
      durationMs: video.durationMs,
      recordedAt: second.addedAt,
      bytes,
    });
    expect(archive.uri(second.id)).toBe(original);
    await archive.update(second.id, { startMs: 0, endMs: video.durationMs });
    expect((await archive.list(project)).find(({ id }) => id === second.id)?.endMs).toBe(video.durationMs);
    await archive.close();
  });

  it('offers the accepted early cut to both editors and exports only that interval from a large recording', async () => {
    const { archive } = await phone();
    disk.availableDiskSpace = 8_000_000_000;
    files.set(video.uri, 2_200_000_000);
    const clip = await archive.importForReview({ ...video, durationMs: 420_000, recordedAt: when });
    const hint = reviewEnding({ trimReleaseMs: 226000, trimStartMs: 207000, trimEndMs: 228000 }, clip.durationMs);
    if (!hint?.trim) {
      throw new Error('Expected an editable interval');
    }
    await archive.updateReview([clip.id], { project, outcome: 'send' });
    const readings = readClips(await archive.reviewClips(), new Map(), new Map());
    const edits = acceptedReadings(readings, new Map([[clip.id, hint.trim]]));
    await archive.finishReview([clip.id], edits);
    const [saved] = await archive.list(project);
    const original = archive.uri(clip.id)!;
    const draft = sendDraft(archive, saved, original);
    const picked = { uri: original, edit: draft.archive.edit, clipMs: saved.durationMs, bytes: saved.bytes };
    expect(picked).toMatchObject({
      clipMs: 420000,
      bytes: 2200000000,
      edit: { trim: hint.trim, coverAtMs: null, muted: true },
    });
    expect(reelPlan(picked, { canCut: true, isIphone: true })).toEqual({ cut: true, fit: 'ok' });
    const cut = vi.fn(async () => ({ uri: 'export.mp4', seconds: 21, bytes: 4000000, width: 720, height: 1280 }));
    const discard = vi.fn();
    const copy = await makeSmallerCopy(
      { ...picked, requireCut: true },
      { signal: new AbortController().signal, onProgress: vi.fn() },
      {
        cut,
        discard,
        app: { isActive: () => true, subscribe: () => vi.fn() },
        sizeOf: () => saved.bytes,
        count: vi.fn(),
        report: vi.fn(),
        now: Date.now,
      },
    );
    expect(cut).toHaveBeenCalledWith(
      { sourceUri: original, startSeconds: 207, endSeconds: 228, muted: true, maxBytes: 45000000 },
      expect.anything(),
    );
    expect(copy).toMatchObject({
      uri: 'export.mp4',
      isCut: true,
      clipMs: 21000,
      edit: { trim: { startMs: 0, endMs: 21000 }, coverAtMs: null },
    });
    copy?.release();
    expect(discard).toHaveBeenCalledExactlyOnceWith('export.mp4');
    expect(archive.uri(clip.id)).toBe(original);
    expect((await archive.list(project))[0].postId).toBeNull();
    await archive.close();
  });

  it('rolls back a stale selection, an invalid tick, and partially reviewed or damaged batches', async () => {
    const { archive } = await phone();
    const first = await archive.importForReview(video);
    const second = await archive.importForReview(video);
    const ids = [first.id, second.id];
    await expect(archive.updateReview([...ids, fixture().id], { outcome: 'send' })).rejects.toThrow();
    await expect(archive.updateReview(ids, { project: { ...project, tickUuid: 'temp-123' } })).rejects.toThrow();
    expect(await archive.reviewClips()).toEqual([first, second]);
    await archive.updateReview([first.id], { project, outcome: 'send' });
    await expect(archive.finishReview(ids)).rejects.toThrow();
    await archive.updateReview([second.id], { project, outcome: 'try' });
    files.set(archive.movie(second.id).uri, bytes - 1);
    await expect(archive.finishReview(ids)).rejects.toThrow();
    expect(await archive.list(project)).toEqual([]);
    expect(await archive.reviewClips()).toMatchObject([{ id: first.id }, { id: second.id, missing: true }]);
    expect(await archive.reviewSummary()).toEqual({ count: 2, bytes });
    expect(archive.uri(second.id)).toBeNull();
    await archive.finishReview([first.id]);
    expect(await archive.reviewClips()).toMatchObject([{ id: second.id, missing: true }]);
    expect(archive.uri(first.id)).toBeTruthy();
    await archive.close();
  });

  it('recovers imports on both sides of the file rename and replays only confirmed deletions', async () => {
    const { archive, db } = await phone();
    for (const suffix of ['incoming', 'copy', 'mp4']) {
      const clip = await archive.importForReview(video);
      db.prepare("UPDATE review SET state='importing' WHERE id=?").run(clip.id);
      files.delete(archive.movie(clip.id).uri);
      files.set('private/' + clip.id + '.' + suffix, bytes);
    }
    const discard = await archive.importForReview(video);
    db.prepare("UPDATE review SET state='removing' WHERE id=?").run(discard.id);
    const partial = await archive.importForReview(video);
    db.prepare("UPDATE review SET state='importing' WHERE id=?").run(partial.id);
    files.delete(archive.movie(partial.id).uri);
    files.set('private/' + partial.id + '.copy', bytes - 1);
    await archive.recover();
    await archive.recover();
    expect(await archive.reviewSummary()).toEqual({ count: 3, bytes: bytes * 3 });
    expect(archive.uri(discard.id)).toBeNull();
    expect(files.size).toBe(4);
    for (const clip of await archive.reviewClips()) {
      expect(archive.uri(clip.id)).toBeTruthy();
    }
    await archive.close();
  });

  it('prevents a personal cloud restore from claiming an inbox movie', async () => {
    const { archive, catalog } = await phone();
    const clip = await archive.importForReview(video);
    for (const id of [clip.id, clip.id.toUpperCase()]) {
      await expect(
        restoreManifest(catalog, {
          version: 1,
          owner: 'owner',
          clip: fixture({ id }),
          revision: 1234,
          digest: 'a'.repeat(64),
        }),
      ).rejects.toThrow();
    }
    expect(await archive.reviewClips()).toEqual([clip]);
    expect(await archive.list(project)).toEqual([]);
    await archive.close();
  });

  it('aborts filing if account ownership changes during a batch', async () => {
    const { archive, catalog, db, retire } = await phone();
    const first = await archive.importForReview(video);
    const second = await archive.importForReview(video);
    const ids = [first.id, second.id];
    await archive.updateReview(ids, { project, outcome: 'try' });
    const stage = catalog.stage.bind(catalog);
    vi.spyOn(catalog, 'stage').mockImplementationOnce(async (clip) => {
      await stage(clip);
      retire();
    });
    await expect(archive.finishReview(ids)).rejects.toThrow();
    expect(db.prepare('SELECT id FROM review').all()).toHaveLength(2);
    expect(await catalog.list(project)).toEqual([]);
    expect(files.size).toBe(3);
    await archive.close();
  });

  it('refuses invalid sources, low disk space and access after retirement', async () => {
    const { archive, retire } = await phone();
    await expect(archive.importForReview({ ...video, recordedAt: NaN })).rejects.toThrow();
    await expect(archive.importForReview({ ...video, uri: 'missing' })).rejects.toThrow();
    disk.availableDiskSpace = 3000;
    await expect(archive.importForReview(video)).rejects.toThrow();
    disk.availableDiskSpace = 2_000_000_000;
    expect(await archive.reviewClips()).toEqual([]);
    const clip = await archive.importForReview(video);
    const stale = archive.reviewClips();
    retire();
    await expect(stale).rejects.toThrow();
    await expect(archive.reviewSummary()).rejects.toThrow();
    await expect(archive.updateReview([clip.id], { outcome: 'try' })).rejects.toThrow();
    await expect(archive.finishReview([clip.id])).rejects.toThrow();
    await expect(archive.discardReview(clip.id)).rejects.toThrow();
    expect(archive.uri(clip.id)).toBeNull();
    expect(files.size).toBe(2);
    await archive.close();
  });
});
