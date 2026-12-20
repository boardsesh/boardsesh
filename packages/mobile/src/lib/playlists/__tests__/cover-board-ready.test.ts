import { beforeEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({ tryGetBackgroundPathsSync: vi.fn() }));
const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('../../background-image-cache', () => ({ tryGetBackgroundPathsSync: lookup.tryGetBackgroundPathsSync }));
vi.mock('../../spray/spray-wall-registry', () => ({ subscribeToSprayWalls: () => () => {} }));

import { coverBoardReady } from '../cover-board-ready';

beforeEach(() => {
  lookup.tryGetBackgroundPathsSync.mockReset();
  platform.OS = 'ios';
});

describe('coverBoardReady', () => {
  it('draws a catalogue board without looking anything up: its art is bundled', () => {
    expect(coverBoardReady('kilter', 8, 17, '26,27')).toBe(true);
    expect(lookup.tryGetBackgroundPathsSync).not.toHaveBeenCalled();
  });

  it('draws a spray wall only when it is registered and its photo is on disk', () => {
    // Not registered: no render data.
    lookup.tryGetBackgroundPathsSync.mockReturnValueOnce(null);
    expect(coverBoardReady('spray', 9001, 9001, '1')).toBe(false);
    // Registered, photo still to download.
    lookup.tryGetBackgroundPathsSync.mockReturnValueOnce({ paths: [], missingCount: 1 });
    expect(coverBoardReady('spray', 9001, 9001, '1')).toBe(false);
    // On disk.
    lookup.tryGetBackgroundPathsSync.mockReturnValueOnce({ paths: ['/walls/9001-v3.jpg'], missingCount: 0 });
    expect(coverBoardReady('spray', 9001, 9001, '1')).toBe(true);
    expect(lookup.tryGetBackgroundPathsSync).toHaveBeenLastCalledWith({
      boardName: 'spray',
      layoutId: 9001,
      sizeId: 9001,
      setIds: [1],
    });
  });

  it('never draws a spray wall in the browser, where its path is the photo’s URL', () => {
    platform.OS = 'web';
    lookup.tryGetBackgroundPathsSync.mockReturnValue({ paths: ['https://photos.example/9001?sig=1'], missingCount: 0 });
    expect(coverBoardReady('spray', 9001, 9001, '1')).toBe(false);
    expect(coverBoardReady('kilter', 8, 17, '26,27')).toBe(true);
  });
});
