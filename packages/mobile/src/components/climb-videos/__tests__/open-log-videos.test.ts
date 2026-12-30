import { beforeEach, expect, it, vi } from 'vitest';

const { openVideo } = vi.hoisted(() => ({ openVideo: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../video-player/open-video', () => ({ openVideo }));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { joinLogVideos } from '../../../lib/climb-videos/log-videos';
import { openLogVideos } from '../open-log-videos';

beforeEach(() => vi.clearAllMocks());

it('plays the one in front of another climber’s log, the rest of it, and then their other videos', () => {
  const leaveClimb = vi.fn();
  const rows = [row({ id: 'early', postedAt: '2026-12-01T10:00:00.000Z' }), row({ id: 'late' })];
  const videos = joinLogVideos({ rows, logs: ['log-1'], isAnswered: true, gone: new Set(), isOwn: false });
  if (!videos) {
    throw new Error('There are two');
  }
  openLogVideos(videos, { climberId: 'kim', leaveClimb });
  expect(openVideo).toHaveBeenCalledWith({
    video: expect.objectContaining({ id: 'late' }),
    list: {
      videos: [expect.objectContaining({ id: 'late' }), expect.objectContaining({ id: 'early' })],
      from: { kind: 'climber', userId: 'kim' },
    },
    leaveClimb,
    source: 'logbook',
  });
});
