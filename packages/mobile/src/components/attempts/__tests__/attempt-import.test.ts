import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptProject } from '../../../lib/attempts/types';
import { saveTake } from '../attempt-import';
import { importAttempts as bringIn } from '../import-attempts';

const picker = vi.hoisted(() => ({ pick: vi.fn(), inspect: vi.fn(), discard: vi.fn() }));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' } } }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({ discardVideo: picker.discard }));
vi.mock('../../video-compare/pick-videos', () => ({ pickVideos: picker.pick }));
vi.mock('../../../lib/share-video/look-at-video', () => ({ lookAtVideo: picker.inspect }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../../modules/video-intake/src', () => ({ videoIntake: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));
vi.mock('../../../lib/picked-videos', () => ({ markVideosPicked: () => {} }));
vi.mock('../../../lib/share-video/shared-video-store', () => ({ onceSharedVideoOpens: () => () => {} }));
const archive = {
  current: vi.fn(),
  importVideo: vi.fn(),
  findRecording: vi.fn(),
};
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
const importAttempts = (to: typeof archive, on: AttemptProject) =>
  bringIn(to as never, on, { way: { kind: 'copy' }, ask: async () => 'leave' });
const measured = { video: { width: 720, height: 1280, seconds: 11.25 }, filmedMs: 1000 };
beforeEach(() => {
  vi.resetAllMocks();
  archive.current.mockReturnValue(true);
  archive.importVideo.mockResolvedValue({});
  archive.findRecording.mockResolvedValue(null);
  picker.inspect.mockResolvedValue(measured);
});

describe('Saving recordings and imports', () => {
  it('saves ten consecutive offline takes to the same fixed project and leaves them unlinked', async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      await saveTake(archive, project, 'camera-' + attempt, { started: attempt * 100_000 });
    }
    expect(archive.importVideo).toHaveBeenCalledTimes(10);
    expect(archive.importVideo).toHaveBeenLastCalledWith(
      project,
      { width: 720, height: 1280, durationMs: 11_250, recordedAt: 1_000_000, uri: 'camera-10' },
      { isFilm: undefined },
    );
    await saveTake(archive, project, 'camera-11', { started: 1, isFilm: true });
    expect(archive.importVideo).toHaveBeenLastCalledWith(project, expect.anything(), { isFilm: true });
    expect(picker.pick).not.toHaveBeenCalled();
  });

  it('can attach a batch to one old log, leaves originals alone and skips corrupt media', async () => {
    picker.pick.mockResolvedValue([{ uri: 'one' }, { uri: 'bad' }, { uri: 'three' }]);
    picker.inspect.mockResolvedValueOnce(measured).mockResolvedValueOnce('unreadable');
    const log = { ...project, sessionId: 'old', tickUuid: 'tick' };
    expect(await importAttempts(archive, log)).toEqual({
      saved: 2,
      total: 3,
      repeats: 0,
      isOnOtherLog: false,
      elsewhere: [],
      canMove: true,
      copied: 0,
    });
    expect(picker.pick).toHaveBeenCalledWith(10, { isWanted: expect.any(Function) });
    expect(archive.importVideo).toHaveBeenCalledTimes(2);
    expect(archive.importVideo).toHaveBeenLastCalledWith(
      log,
      expect.objectContaining({ uri: 'three', recordedAt: 1000 }),
      { isFilm: undefined },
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
    expect(await importAttempts(archive, project)).toEqual({
      saved: 0,
      total: 6,
      repeats: 0,
      isOnOtherLog: false,
      elsewhere: [],
      canMove: true,
      copied: 0,
    });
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
    expect(await importAttempts(archive, project)).toEqual({
      saved: 0,
      total: 1,
      repeats: 0,
      isOnOtherLog: false,
      elsewhere: [],
      canMove: true,
      copied: 0,
    });
    expect(picker.inspect).not.toHaveBeenCalled();
    archive.current.mockReturnValueOnce(true);
    await expect(saveTake(archive, project, 'photo')).rejects.toThrow('Video unavailable');
    expect(archive.importVideo).not.toHaveBeenCalled();
  });
});

it('stops waiting for the picker when the account changes', async () => {
  picker.pick.mockResolvedValue([]);
  await importAttempts(archive, project);
  const { isWanted } = picker.pick.mock.calls[0][1];
  expect(isWanted()).toBe(true);
  archive.current.mockReturnValue(false);
  expect(isWanted()).toBe(false);
});

it('stores one that is here already again only where nobody looks for it', async () => {
  archive.findRecording.mockResolvedValue('known');
  const onRepeat = vi.fn();
  expect(await saveTake(archive, project, 'photo', { onRepeat })).toBeNull();
  expect(onRepeat).toHaveBeenCalledExactlyOnceWith('known');
  expect(archive.importVideo).not.toHaveBeenCalled();
  // Links are off.
  picker.pick.mockResolvedValue([{ uri: 'photo' }]);
  expect(await importAttempts(archive, project)).toMatchObject({ saved: 1 });
  // The time it was picked says nothing about which video it is.
  picker.inspect.mockResolvedValue({ ...measured, filmedMs: null });
  expect(await saveTake(archive, project, 'photo', { onRepeat })).not.toBeNull();
  expect(archive.findRecording).toHaveBeenCalledOnce();
});

it('leaves the time open of a video that doesn’t say it, unless the camera here made it', async () => {
  picker.inspect.mockResolvedValue({ ...measured, filmedMs: null });
  await saveTake(archive, project, 'photo');
  await saveTake(archive, project, 'camera', { started: 70 });
  expect(archive.importVideo.mock.calls.map(([, { recordedAt }]) => recordedAt)).toEqual([undefined, 70]);
});
