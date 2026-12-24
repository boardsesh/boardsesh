import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Imported by path — see cache-dir-io.test.ts for why.
import { Directory, __resetFileSystem, __seedFileSystem } from '../../../test/expo-file-system-stub';
import { sweepClipLeftovers } from '../sweep-clip-leftovers';

const NOW = 1_800_000_000_000;
const MINUTE_MS = 60_000;
const namesIn = (folder: string) => new Directory(folder).list().map(({ name }) => name);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  __resetFileSystem();
  vi.useRealTimers();
});

describe('sweepClipLeftovers', () => {
  it('takes away what an app that was killed left, and nothing Instagram may still be reading', async () => {
    const old = NOW - 61 * MINUTE_MS;
    __seedFileSystem({
      'cache/video-cut': {
        'killed.mp4': { size: 20_000_000, lastModified: old },
        'handed-over.mp4': { size: 18_000_000, lastModified: NOW - 5 * MINUTE_MS },
      },
      'cache/view-snapshot': { 'sticker.png': { size: 40_000, lastModified: old } },
      'cache/ImagePicker': { 'picked.mp4': { size: 12_000_000, lastModified: old } },
    });
    expect(await sweepClipLeftovers()).toBe(20_040_000);
    expect(namesIn('cache/video-cut')).toEqual(['handed-over.mp4']);
    expect(namesIn('cache/view-snapshot')).toEqual([]);
    expect(namesIn('cache/ImagePicker')).toEqual(['picked.mp4']);
  });

  it('has nothing to do on a phone that never made a clip', async () => {
    expect(await sweepClipLeftovers()).toBe(0);
  });
});
