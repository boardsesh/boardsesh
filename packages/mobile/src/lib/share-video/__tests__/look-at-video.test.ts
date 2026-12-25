import { beforeEach, describe, expect, it, vi } from 'vitest';

const { video } = vi.hoisted(() => ({
  video: {
    duration: 24.5,
    track: { width: 1080, height: 1920 } as { width: number; height: number } | null,
    frame: { width: 270, height: 480 },
    opens: true,
    hasStart: true,
    asked: [] as number[],
    filmed: 123 as number | null | 'broken',
  },
}));
vi.mock('expo-file-system', () => ({
  FileMode: { ReadOnly: 'r' },
  File: class {
    size = 5;
    open = () => ({ offset: 0, readBytes: async () => new Uint8Array(), close: () => {} });
  },
}));
vi.mock('../../climb-videos/video-still', () => ({
  openForStill: async (_uri: string, use: (player: unknown) => Promise<unknown>) => {
    if (!video.opens) {
      throw new Error('file:///cache/secret-name.mov can not be opened');
    }
    return use({
      duration: video.duration,
      videoTrack: video.track && { size: video.track },
      availableVideoTracks: [],
      generateThumbnailsAsync: async ([moment]: number[]) => {
        video.asked.push(moment);
        if (moment === 0 && !video.hasStart) {
          throw new Error('Nothing at 0');
        }
        return [video.frame];
      },
    });
  },
}));
vi.mock('../recording-time', () => ({
  recordingTime: async () => {
    if (video.filmed === 'broken') {
      throw new Error('It reads past the end');
    }
    return video.filmed;
  },
}));

import { lookAtVideo } from '../look-at-video';

beforeEach(() => {
  Object.assign(video, {
    duration: 24.5,
    track: { width: 1080, height: 1920 },
    frame: { width: 270, height: 480 },
    opens: true,
    hasStart: true,
    asked: [],
    filmed: 123,
  });
});
const look = () => lookAtVideo('own.mov', 1_000);

describe('lookAtVideo', () => {
  it('finds its length, its shape, its first frame and when it was filmed', async () => {
    expect(await look()).toEqual({
      video: { uri: 'own.mov', seconds: 24.5, width: 1080, height: 1920, bytes: null },
      still: video.frame,
      filmedMs: 123,
    });
    expect(video.asked).toEqual([0]);
  });

  it('goes by the picture for which way up it is, not by how it was stored', async () => {
    video.track = { width: 1920, height: 1080 };
    expect(await look()).toMatchObject({ video: { width: 1080, height: 1920 } });
  });

  it('has a later frame when there is none at the start', async () => {
    video.hasStart = false;
    expect(await look()).toMatchObject({ still: video.frame });
    expect(video.asked).toEqual([0, 0.5]);
  });

  it('does without the shape of the track', async () => {
    video.track = null;
    expect(await look()).toMatchObject({ video: { width: 270, height: 480 } });
  });

  it('is still a good video when nobody can tell when it was filmed', async () => {
    video.filmed = 'broken';
    expect(await look()).toMatchObject({ filmedMs: null, video: { seconds: 24.5 } });
  });

  it.each([0, Number.NaN])('says that one of %s seconds is empty', async (duration) => {
    video.duration = duration;
    expect(await look()).toBe('empty');
  });

  it('says that one which does not open is unreadable', async () => {
    video.opens = false;
    expect(await look()).toBe('unreadable');
  });
});
