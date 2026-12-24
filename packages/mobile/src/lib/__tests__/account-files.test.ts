import { beforeEach, describe, expect, it, vi } from 'vitest';

const { cleared } = vi.hoisted(() => ({ cleared: [] as string[] }));
vi.mock('../spray/spray-photo-store', () => ({ clearStoredSprayPhotos: () => cleared.push('spray photos') }));
vi.mock('../video-compare/comparison-store', () => ({ clearComparisons: () => cleared.push('comparisons') }));
vi.mock('../video-post/kept-videos', () => ({ keptVideos: { clear: () => cleared.push('kept videos') } }));
vi.mock('../video-post/post-storage', () => ({ postStorage: { clear: () => cleared.push('posts') } }));
vi.mock('../video-post/video-parts', () => ({
  videoParts: { sweep: (isWanted: () => boolean) => !isWanted() && cleared.push('parts') },
}));
import { clearAccountFiles } from '../account-files';

beforeEach(() => {
  cleared.length = 0;
});

describe('clearAccountFiles', () => {
  it('takes every file of an account that leaves', () => {
    clearAccountFiles();
    expect(cleared).toEqual(['spray photos', 'comparisons', 'kept videos', 'parts', 'posts']);
  });

  it("keeps the climber's own videos when only the session ran out", () => {
    clearAccountFiles({ keepVideos: true });
    expect(cleared).toEqual(['spray photos']);
  });
});
