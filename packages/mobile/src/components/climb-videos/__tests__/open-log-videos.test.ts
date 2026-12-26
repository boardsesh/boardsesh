import { beforeEach, describe, expect, it, vi } from 'vitest';

const { phone, openVideo, openAttempts } = vi.hoisted(() => ({
  phone: { archive: { owner: 'alex' } as { owner: string } | null },
  openVideo: vi.fn(),
  openAttempts: vi.fn(),
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ currentArchive: () => phone.archive }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../attempts/open-attempts', () => ({ openAttempts }));
vi.mock('../../video-player/open-video', () => ({ openVideo }));

import type { Attempt } from '../../../lib/attempts/types';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { joinLogVideos } from '../../../lib/climb-videos/log-videos';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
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

  it('lists all of them as soon as one is private, and never puts that one in the player for posted videos', () => {
    tap([myRow()], [saved('try')]);
    expect(openVideo).not.toHaveBeenCalled();
    expect(openAttempts).toHaveBeenCalledWith(project, 'alex', undefined);
  });

  it('plays a single private one at once', () => {
    const only = saved('try');
    tap([], [only]);
    expect(openAttempts).toHaveBeenCalledWith(project, 'alex', only);
  });

  it('opens nothing for an account that just left', () => {
    phone.archive = null;
    tap([], [saved('try')]);
    expect([openVideo, openAttempts].flatMap(({ mock }) => mock.calls)).toEqual([]);
  });
});
