import { beforeEach, describe, expect, it, vi } from 'vitest';

const { phone, openVideo, openAttemptVideos, openAttempts } = vi.hoisted(() => ({
  phone: { archive: { owner: 'alex' } as { owner: string } | null },
  openVideo: vi.fn(),
  openAttemptVideos: vi.fn(),
  openAttempts: vi.fn(),
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ currentArchive: () => phone.archive }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../attempts/open-attempts', () => ({ openAttempts }));
vi.mock('../../video-player/open-video', () => ({ openVideo, openAttemptVideos }));

import type { Attempt } from '../../../lib/attempts/types';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { joinLogVideos } from '../../../lib/climb-videos/log-videos';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import type { AttemptsToWatch, VideoToWatch } from '../../video-player/open-video';
import { openLogVideos } from '../open-log-videos';

const { id: _id, ...project } = saved('any');
const tap = (rows: ClimbVideo[], clips: Attempt[] = [], isOwn = true, leaveClimb?: () => void) => {
  const videos = joinLogVideos({ rows, clips, logs: ['log-1'], isAnswered: true, gone: new Set(), isOwn });
  if (videos) {
    openLogVideos(videos, { climberId: isOwn ? 'alex' : 'kim', project: isOwn ? project : undefined, leaveClimb });
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  phone.archive = { owner: 'alex' };
});

describe('a tap on the videos of a log', () => {
  it('plays the one in front, then the rest of this log, then goes on with their other videos', () => {
    const leaveClimb = vi.fn();
    const rows = [row({ id: 'early', postedAt: '2026-12-01T10:00:00.000Z' }), row({ id: 'late' })];
    tap(rows, [], false, leaveClimb);
    expect(openVideo).toHaveBeenCalledWith({
      video: expect.objectContaining({ id: 'late' }),
      list: {
        videos: [expect.objectContaining({ id: 'late' }), expect.objectContaining({ id: 'early' })],
        from: { kind: 'climber', userId: 'kim' },
      },
      leaveClimb,
    });
    expect(openAttempts).not.toHaveBeenCalled();
  });

  /** The only player that opened, by what is on its pages. */
  const played = () => {
    const calls = openAttemptVideos.mock.calls as [AttemptsToWatch][];
    expect([calls.length, openVideo.mock.calls.length, openAttempts.mock.calls.length]).toEqual([1, 0, 0]);
    const [[toWatch]] = calls;
    return { ...toWatch, ids: [...toWatch.posted, ...toWatch.attempts].map(({ id }) => id) };
  };

  it('plays what is posted first, and then the private attempts of the log, newest first', () => {
    const leaveClimb = vi.fn();
    tap(
      [myRow({ id: 'posted' })],
      [saved('old', { recordedAt: 1 }), saved('new', { recordedAt: 2 })],
      true,
      leaveClimb,
    );
    expect(played()).toMatchObject({ owner: 'alex', ids: ['posted', 'new', 'old'], leaveClimb });
  });

  it('plays private attempts without a posted one: a single one, and several', () => {
    tap([], [saved('try')]);
    expect(played().ids).toEqual(['try']);
    vi.clearAllMocks();
    tap([], [saved('one', { recordedAt: 2 }), saved('two', { recordedAt: 1 })]);
    expect(played().ids).toEqual(['one', 'two']);
  });

  it('has My attempts one step away, and opens it for this log', () => {
    tap([], [saved('try')]);
    const { seeAttempts, attemptsOfLog } = played();
    expect(attemptsOfLog).toBeUndefined();
    seeAttempts?.();
    expect(openAttempts).toHaveBeenCalledWith(project, 'alex');
  });

  it('plays a log with an attempt that is not counted on it, and says so on its own videos only', () => {
    tap([myRow({ id: 'posted' })], [saved('clip', { postId: 'elsewhere' })]);
    expect([openAttemptVideos, openAttempts].flatMap(({ mock }) => mock.calls)).toEqual([]);
    const [[{ video, attemptsOfLog }]] = openVideo.mock.calls as [VideoToWatch][];
    expect([video.id, attemptsOfLog?.videos]).toEqual(['posted', ['posted']]);
    attemptsOfLog?.open();
    expect(openAttempts).toHaveBeenCalledWith(project, 'alex');
  });

  it('plays the posted one while the saved attempts are not open yet', () => {
    phone.archive = null;
    tap([myRow({ id: 'posted' })], [saved('try')]);
    expect(openVideo).toHaveBeenCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ id: 'posted' }) }),
    );
  });

  it('opens nothing for an account that just left', () => {
    phone.archive = null;
    tap([], [saved('try')]);
    expect([openVideo, openAttemptVideos, openAttempts].flatMap(({ mock }) => mock.calls)).toEqual([]);
  });
});
