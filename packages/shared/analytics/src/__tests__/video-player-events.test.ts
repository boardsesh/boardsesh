import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import { VIDEO_PLAYER_EVENTS, videoSwipeTimed } from '../video-player-events';

describe('the first swipe to a next video', () => {
  it('says how long it took and what was ready, and not which video or whose', () => {
    const swipe = {
      outcome: 'played',
      waitMs: 212.4,
      preloaded: true,
      metered: false,
      video: 'video-1',
      climber: 'kim',
      number: 2,
    } as const;
    expect(videoSwipeTimed(swipe)).toEqual({
      name: 'Video Swipe Timed',
      properties: { outcome: 'played', wait_ms: 212, preloaded: true, metered: false },
    });
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(Object.values(VIDEO_PLAYER_EVENTS).filter((name) => shared.includes(name))).toEqual([]);
  });
});
