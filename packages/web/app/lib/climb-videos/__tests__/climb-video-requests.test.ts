import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const server = vi.hoisted(() => ({ answer: {} as unknown }));
vi.mock('@/app/lib/graphql/client', () => ({ executeGraphQL: async () => server.answer }));

import type { WatchableVideo } from '../climb-video-requests';
import { CLIMB_VIDEO_LIST_CAP, fetchClimbVideo, fetchClimbVideos } from '../climb-video-requests';

const row = (id: string, change: Partial<WatchableVideo> = {}): WatchableVideo => ({
  id,
  boardName: 'kilter',
  climbUuid: 'CLIMB',
  climbName: 'Test Climb',
  layoutId: 1,
  difficulty: '6c/V5',
  angle: 40,
  state: 'READY',
  postedAt: '2026-12-01T10:00:00.000Z',
  width: 1080,
  height: 1920,
  posterUrl: `https://video.example/${id}/poster-small.jpg`,
  climber: { displayName: 'Sam' },
  ...change,
});
// The climber's own upload on a spray wall they lost: finished, listed for them, with no cover to watch.
const ownUnwatchable = row('own', { posterUrl: null });

beforeEach(() => {
  server.answer = {};
});

describe('what www offers to play', () => {
  it('gives the shared link of a finished video this visitor can only manage no Play, at once', async () => {
    server.answer = { climbVideo: ownUnwatchable };
    await expect(fetchClimbVideo('own', 'token-a')).resolves.toBeNull();
    server.answer = { climbVideo: row('one') };
    await expect(fetchClimbVideo('one', 'token-a')).resolves.toMatchObject({ id: 'one' });
    server.answer = { climbVideo: row('busy', { state: 'PROCESSING' }) };
    await expect(fetchClimbVideo('busy', 'token-a')).resolves.toBeNull();
  });

  it('leaves such a video out of a climb’s list, and still sees the server’s cap on the whole answer', async () => {
    server.answer = { climbVideos: [row('one'), ownUnwatchable] };
    await expect(fetchClimbVideos('kilter', 'CLIMB', 'token-a')).resolves.toEqual({
      videos: [row('one')],
      reachedCap: false,
    });
    const full = Array.from({ length: CLIMB_VIDEO_LIST_CAP }, (_, index) =>
      index === 0 ? ownUnwatchable : row(`${index}`),
    );
    server.answer = { climbVideos: full };
    const { videos, reachedCap } = await fetchClimbVideos('kilter', 'CLIMB', 'token-a');
    expect(videos).toHaveLength(CLIMB_VIDEO_LIST_CAP - 1);
    expect(reachedCap).toBe(true);
  });
});
