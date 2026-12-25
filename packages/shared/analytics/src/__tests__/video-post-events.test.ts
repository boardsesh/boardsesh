import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import { VIDEO_POST_EVENTS, videoMadeSmaller } from '../video-post-events';

const MB = 1024 * 1024;

describe('a smaller copy of a large video', () => {
  it('is counted in whole megabytes and seconds, and says nothing else', () => {
    const copy = {
      outcome: 'made',
      fromBytes: 512.6 * MB,
      toBytes: 100.2 * MB,
      clipMs: 45_400,
      tookMs: 31_250.7,
      file: 'IMG_0042.MOV',
      climb: 'Proud Mary',
    } as const;
    expect(videoMadeSmaller(copy)).toEqual({
      name: 'Video Made Smaller',
      properties: { outcome: 'made', from_mb: 513, to_mb: 100, clip_seconds: 45, took_ms: 31_251 },
    });
  });

  it('has no size when there was no copy', () => {
    const stopped = { outcome: 'stopped', fromBytes: 300 * MB, toBytes: null, clipMs: 9_000, tookMs: 12 } as const;
    expect(videoMadeSmaller(stopped).properties.to_mb).toBeNull();
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(Object.values(VIDEO_POST_EVENTS).filter((name) => shared.includes(name))).toEqual([]);
  });
});
