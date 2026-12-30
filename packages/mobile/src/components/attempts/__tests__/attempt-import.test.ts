import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptProject } from '../../../lib/attempts/types';
import { saveTake } from '../attempt-import';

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
});

it('stores one that is here already again only where nobody looks for it', async () => {
  archive.findRecording.mockResolvedValue('known');
  const onRepeat = vi.fn();
  expect(await saveTake(archive, project, 'photo', { onRepeat })).toBeNull();
  expect(onRepeat).toHaveBeenCalledExactlyOnceWith('known');
  expect(archive.importVideo).not.toHaveBeenCalled();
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
