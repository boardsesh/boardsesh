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
  // Both only hold the number to the sums behind it. No phone is measured here.
  it('has room for a few seconds of picture without any sound', () => {
    const seconds = (megabits: number) => (FILE_READ_AHEAD_BYTES * 8) / (megabits * 1_000_000);
    expect(seconds(39)).toBeGreaterThan(8);
    expect(seconds(100)).toBeGreaterThan(3);
  });

  it('leaves room for two players next to the cutter in the 192 MB of a small phone', () => {
    // 1 MiB and one large frame over the limit, and 6% for how Java stores it.
    const inJava = (limit: number) => (limit + 5 * MIB) * 1.0625;
    // What media3 gives the cutter's own player for a file: 300 pieces of 64 KiB for picture, 200 for sound.
    const cutter = inJava((500 * MIB) / 16);
    // 178 measured with the preview open, less the 147 of a player without a limit.
    const appItself = 31 * MIB;
    expect(appItself + 2 * inJava(FILE_READ_AHEAD_BYTES) + cutter).toBeLessThan(192 * MIB * 0.9);
  });
});
