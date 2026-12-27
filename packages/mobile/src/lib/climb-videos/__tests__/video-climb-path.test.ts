import { describe, expect, it } from 'vitest';
import { videoClimbPath } from '../video-climb-path';

const video = { boardName: 'kilter', layoutId: 1, angle: 40, climbUuid: 'ABC123', climbName: 'Floats Your Boat' };

describe('videoClimbPath', () => {
  it("names the climb's readable page at the video's angle", () => {
    const path = videoClimbPath(video);
    expect(path).toMatch(/^\/kilter\/[^/]+\/[^/]+\/[^/]+\/40\/view\/floats-your-boat-ABC123$/);
  });

  it.each([
    ['a spray wall', { ...video, boardName: 'spray' }],
    ['no layout', { ...video, layoutId: null }],
    ['no climb', { ...video, climbUuid: '' }],
    ['a board it does not know', { ...video, boardName: 'unknown' }],
  ])('is null for %s', (_label, of) => {
    expect(videoClimbPath(of)).toBeNull();
  });
});
