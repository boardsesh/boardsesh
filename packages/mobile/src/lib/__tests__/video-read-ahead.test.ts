import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BufferOptions, VideoSource } from 'expo-video';

const { phone } = vi.hoisted(() => ({ phone: { os: 'android' } }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));

import { FILE_READ_AHEAD_BYTES, limitReadAhead } from '../video-read-ahead';

const MIB = 1024 * 1024;
const untouched: BufferOptions = {};
const optionsFor = (source: VideoSource) => {
  const player = { bufferOptions: untouched };
  limitReadAhead(player, source);
  return player.bufferOptions;
};

beforeEach(() => {
  phone.os = 'android';
});

describe('limitReadAhead', () => {
  it.each<VideoSource>([
    'file:///data/user/0/app/cache/try.mp4',
    'content://media/picker/0/42',
    '/data/user/0/app/cache/try.mp4',
    { uri: 'file:///data/user/0/app/cache/try.mp4' },
  ])('limits the bytes of a video on the phone, and nothing else: %j', (source) => {
    expect(optionsFor(source)).toEqual({ maxBufferBytes: FILE_READ_AHEAD_BYTES });
  });

  it.each<VideoSource>([
    'https://stream.example/one.m3u8',
    'HTTP://stream.example/one.mp4',
    { uri: 'https://stream.example/one.m3u8', contentType: 'hls', useCaching: false },
  ])('leaves a stream alone: %j', (source) => {
    expect(optionsFor(source)).toBe(untouched);
  });

  it.each(['ios', 'web'])('does nothing on %s', (os) => {
    phone.os = os;
    expect(optionsFor('file:///try.mp4')).toBe(untouched);
  });
});

describe('the limit', () => {
  it('is enough for a file whose sound comes late', () => {
    // ExoPlayer reads at most 10 MiB of an MP4's picture before it goes back for the sound. There has to
    // be room for more picture after that.
    expect(FILE_READ_AHEAD_BYTES).toBeGreaterThanOrEqual(2 * 10 * MIB);
    // In a file that comes in fragments it doesn't go back. Two seconds of 100 Mbit/s is a long one.
    expect(FILE_READ_AHEAD_BYTES).toBeGreaterThanOrEqual((2 * 100_000_000) / 8);
  });

  it('leaves room for two players and a cut in the 192 MB of a small phone', () => {
    // 1 MiB and one large frame over the limit, and 6% for how Java stores it.
    const mostPerPlayer = (FILE_READ_AHEAD_BYTES + 5 * MIB) * 1.0625;
    const appItself = 47 * MIB;
    expect(appItself + 3 * mostPerPlayer).toBeLessThan(192 * MIB * 0.8);
  });
});
