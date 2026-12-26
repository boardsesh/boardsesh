import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Imported by path — see cache-dir-io.test.ts for why.
import { Directory, __resetFileSystem, __seedFileSystem } from '../../../test/expo-file-system-stub';
import { sweepClipLeftovers } from '../sweep-clip-leftovers';

const picked = vi.hoisted(() => ({ any: false }));
vi.mock('../picked-videos', () => ({ hasPickedVideos: () => picked.any }));

const NOW = 1_800_000_000_000;
const MINUTE_MS = 60_000;
const namesIn = (folder: string) => new Directory(folder).list().map(({ name }) => name);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  picked.any = false;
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
      'cache/VideoStills': { 'still.jpg': { size: 30_000, lastModified: old } },
    });
    expect(await sweepClipLeftovers()).toBe(20_070_000);
    expect(namesIn('cache/video-cut')).toEqual(['handed-over.mp4']);
    expect(namesIn('cache/view-snapshot')).toEqual([]);
  });

  it('takes away the copies for Instagram of an app that was killed after a share', async () => {
    __seedFileSystem({
      'cache/boardsesh-reel-clips': {
        'shared.mp4': { size: 123_000_000, lastModified: NOW - 61 * MINUTE_MS },
        'picked.MOV': { size: 40_000_000, lastModified: NOW - 61 * MINUTE_MS },
        'handed-over.mp4': { size: 18_000_000, lastModified: NOW - 5 * MINUTE_MS },
      },
    });
    expect(await sweepClipLeftovers()).toBe(163_000_000);
    expect(namesIn('cache/boardsesh-reel-clips')).toEqual(['handed-over.mp4']);
  });

  it('takes away the picked videos of a screen that was killed, and no photo of another one', async () => {
    const old = NOW - 61 * MINUTE_MS;
    __seedFileSystem({
      'cache/ImagePicker': {
        '3k.MOV': { size: 513_000_000, lastModified: old },
        'copy.mp4': { size: 12_000_000, lastModified: old },
        'wall.jpg': { size: 4_000_000, lastModified: old },
        'handed-over.mp4': { size: 18_000_000, lastModified: NOW - 5 * MINUTE_MS },
      },
    });
    expect(await sweepClipLeftovers()).toBe(525_000_000);
    expect(namesIn('cache/ImagePicker')).toEqual(['wall.jpg', 'handed-over.mp4']);
  });

  it('takes away an import that was cut off, folder by folder', async () => {
    __seedFileSystem({
      'cache/VideoIntake': {},
      'cache/VideoIntake/one': { 'a.mov': { size: 900_000_000, lastModified: NOW - 61 * MINUTE_MS } },
      'cache/VideoIntake/two': { 'b.mov': { size: 1, lastModified: NOW - 5 * MINUTE_MS } },
    });
    expect(await sweepClipLeftovers()).toBe(900_000_000);
    expect(namesIn('cache/VideoIntake/one')).toEqual([]);
    expect(namesIn('cache/VideoIntake/two')).toEqual(['b.mov']);
  });

  it('leaves them all once a video was picked, because that one can be as old as the climb', async () => {
    picked.any = true;
    const filmed = { size: 1, lastModified: NOW - 9_999 * MINUTE_MS };
    __seedFileSystem({
      'cache/ImagePicker': { 'filmed.mov': filmed },
      'cache/VideoIntake': {},
      'cache/VideoIntake/one': { 'filmed.mov': filmed },
      'cache/boardsesh-reel-clips': { 'on-its-way-to-instagram.mov': filmed },
    });
    expect(await sweepClipLeftovers()).toBe(0);
    expect(namesIn('cache/ImagePicker')).toEqual(['filmed.mov']);
    expect(namesIn('cache/boardsesh-reel-clips')).toEqual(['on-its-way-to-instagram.mov']);
  });

  it('has nothing to do on a phone that never made a clip', async () => {
    expect(await sweepClipLeftovers()).toBe(0);
  });
});
