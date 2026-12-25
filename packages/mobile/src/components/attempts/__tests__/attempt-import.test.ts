import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptProject } from '../../../lib/attempts/types';
import { importAttempts, importForReview, saveTake } from '../attempt-import';

const picker = vi.hoisted(() => ({ pick: vi.fn(), inspect: vi.fn(), discard: vi.fn() }));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' } } }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({ discardVideo: picker.discard }));
vi.mock('../../video-compare/pick-videos', () => ({ pickVideos: picker.pick }));
vi.mock('../../../lib/share-video/look-at-video', () => ({ lookAtVideo: picker.inspect }));
const archive = { current: vi.fn(), importVideo: vi.fn() };
const project: AttemptProject = {
  boardName: 'kilter',
  layoutId: 1,
  climbName: 'River',
  climbUuid: 'project',
  angle: 40,
  isMirror: false,
  sessionId: 'active',
  tickUuid: null,
};
const measured = { video: { width: 720, height: 1280, seconds: 11.25 }, filmedMs: 1000 };
beforeEach(() => {
  vi.resetAllMocks();
  archive.current.mockReturnValue(true);
  picker.inspect.mockResolvedValue(measured);
});

describe('Saving recordings and imports', () => {
  it('saves ten consecutive offline takes to the same fixed project and leaves them unlinked', async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      await saveTake(archive, project, 'camera-' + attempt, attempt * 100_000);
    }
    expect(archive.importVideo).toHaveBeenCalledTimes(10);
    expect(archive.importVideo).toHaveBeenLastCalledWith(project, {
      width: 720,
      height: 1280,
      durationMs: 11_250,
      recordedAt: 1_000_000,
      uri: 'camera-10',
    });
    expect(picker.pick).not.toHaveBeenCalled();
  });

  it('can attach a batch to one old log, leaves originals alone and skips corrupt media', async () => {
    picker.pick.mockResolvedValue([{ uri: 'one' }, { uri: 'bad' }, { uri: 'three' }]);
    picker.inspect.mockResolvedValueOnce(measured).mockResolvedValueOnce('unreadable');
    const log = { ...project, sessionId: 'old', tickUuid: 'tick' };
    expect(await importAttempts(archive, log)).toEqual({ saved: 2, total: 3 });
    expect(picker.pick).toHaveBeenCalledWith(10, { isWanted: expect.any(Function) });
    expect(archive.importVideo).toHaveBeenCalledTimes(2);
    expect(archive.importVideo).toHaveBeenLastCalledWith(
      log,
      expect.objectContaining({ uri: 'three', recordedAt: 1000 }),
    );
  });

  it('discards failed and unprocessed project picker files only inside the app cache', async () => {
    picker.pick.mockResolvedValue([
      { uri: 'file:///cache/ImagePicker/broken' },
      { uri: 'file:///cache/ImagePicker/pending' },
      { uri: 'file:///library/original' },
      { uri: 'file:///cache-backup/image' },
      { uri: 'file:///cache/../library/original' },
      { uri: 'file:///cache/%2E%2e/library/original' },
    ]);
    picker.inspect.mockImplementationOnce(() => {
      archive.current.mockReturnValue(false);
      throw new Error('Unreadable');
    });
    expect(await importAttempts(archive, project)).toEqual({ saved: 0, total: 6 });
    expect(picker.inspect).toHaveBeenCalledOnce();
    expect(picker.discard.mock.calls.flat()).toEqual([
      'file:///cache/ImagePicker/broken',
      'file:///cache/ImagePicker/pending',
    ]);
  });

  it('does not place a historical video in a live session or guess that it was a send', async () => {
    picker.pick.mockResolvedValue([{ uri: 'old' }]);
    await importAttempts(archive, project);
    const [target, source] = archive.importVideo.mock.calls[0];
    expect(target.sessionId).toBeNull();
    expect(source.outcome).toBeUndefined();
  });

  it('stops a late picker or an in-flight probe on an account transition', async () => {
    archive.current.mockReturnValue(false);
    picker.pick.mockResolvedValue([{ uri: 'one' }]);
    expect(await importAttempts(archive, project)).toEqual({ saved: 0, total: 1 });
    expect(picker.inspect).not.toHaveBeenCalled();
    archive.current.mockReturnValueOnce(true);
    await expect(saveTake(archive, project, 'photo')).rejects.toThrow('Video unavailable');
    expect(archive.importVideo).not.toHaveBeenCalled();
  });
});

describe('Selecting recordings for review', () => {
  it('cancels queued picker requests on account switch or when leaving review', async () => {
    const active = vi.fn().mockReturnValue(true);
    picker.pick.mockResolvedValue([]);
    await importAttempts(archive, project);
    await importForReview({ ...archive, importForReview: vi.fn() }, vi.fn(), active);
    const projectWanted = picker.pick.mock.calls[0][1].isWanted;
    const reviewWanted = picker.pick.mock.calls[1][1].isWanted;
    expect(projectWanted()).toBe(true);
    expect(reviewWanted()).toBe(true);
    active.mockReturnValue(false);
    expect(reviewWanted()).toBe(false);
    active.mockReturnValue(true);
    archive.current.mockReturnValue(false);
    expect(projectWanted()).toBe(false);
    expect(reviewWanted()).toBe(false);
  });

  it('retains an unknown filming time, handles a corrupt middle file and leaves originals alone', async () => {
    const stage = vi.fn().mockResolvedValueOnce({ id: 'one' }).mockResolvedValueOnce({ id: 'two' });
    const progress = vi.fn();
    picker.inspect.mockResolvedValueOnce({ ...measured, filmedMs: null }).mockResolvedValueOnce('empty');
    picker.pick.mockResolvedValue([
      { uri: 'file:///cache/ImagePicker/first' },
      { uri: 'file:///cache/bad' },
      { uri: 'file:///library/last' },
    ]);
    const result = await importForReview({ ...archive, importForReview: stage }, progress, () => true);
    expect(picker.pick).toHaveBeenCalledWith(50, { isWanted: expect.any(Function) });
    expect(result).toEqual({ total: 3, imported: new Set(['one', 'two']) });
    expect(stage.mock.calls[0][0].recordedAt).toBeUndefined();
    expect(stage.mock.calls[1][0].recordedAt).toBe(1000);
    expect(progress).toHaveBeenLastCalledWith(3, 3);
    expect(picker.discard.mock.calls.flat()).toEqual(['file:///cache/ImagePicker/first', 'file:///cache/bad']);
  });
  it('disposes unprocessed picker copies when the account changes during inspection', async () => {
    const stage = vi.fn();
    picker.pick.mockResolvedValue([
      { uri: 'file:///cache/one' },
      { uri: 'file:///cache/two' },
      { uri: 'file:///cache-backup/three' },
    ]);
    picker.inspect.mockImplementationOnce(() => {
      archive.current.mockReturnValue(false);
      return measured;
    });
    await importForReview({ ...archive, importForReview: stage }, vi.fn(), () => true);
    expect(stage).not.toHaveBeenCalled();
    expect(picker.inspect).toHaveBeenCalledTimes(1);
    expect(picker.discard.mock.calls.flat()).toEqual(['file:///cache/one', 'file:///cache/two']);
  });
});
