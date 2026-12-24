import { beforeEach, describe, expect, it, vi } from 'vitest';

const { cleared, lists } = vi.hoisted(() => ({ cleared: [] as string[], lists: new Map<string, string>() }));
vi.mock('../spray/spray-photo-store', () => ({ clearStoredSprayPhotos: () => cleared.push('spray photos') }));
vi.mock('../video-compare/comparison-store', () => ({ clearComparisons: () => cleared.push('comparisons') }));
vi.mock('../video-post/kept-videos', () => ({
  keptVideos: { clear: (except: string | null) => cleared.push(`kept videos but ${except}`) },
}));
vi.mock('../video-post/post-storage', () => ({
  postStorage: {
    owners: () => [...lists.keys()],
    read: (owner: string) => lists.get(owner) ?? null,
    write: (owner: string, posts: string) => lists.set(owner, posts),
    remove: (owner: string) => {
      cleared.push(`posts of ${owner}`);
      lists.delete(owner);
    },
  },
}));
vi.mock('../video-post/video-parts', () => ({
  videoParts: { sweep: (isWanted: () => boolean) => !isWanted() && cleared.push('parts') },
}));
import { clearAccountFiles } from '../account-files';

beforeEach(() => {
  cleared.length = 0;
  lists.clear();
  lists.set('alex', '[]');
});

describe('clearAccountFiles', () => {
  it('takes every file of an account that leaves', () => {
    clearAccountFiles();
    expect(cleared).toEqual(['spray photos', 'comparisons', 'kept videos but null', 'parts', 'posts of alex']);
  });

  it("keeps the climber's own videos when only the session ran out", () => {
    clearAccountFiles({ keepVideos: true });
    expect(cleared).toEqual(['spray photos']);
  });

  it('leaves the videos of whoever is signed in by now', () => {
    lists.set('kim', '[]');
    clearAccountFiles({ signedIn: 'kim' });
    expect(cleared).toEqual(['spray photos', 'comparisons', 'kept videos but kim', 'posts of alex']);
    expect([...lists.keys()]).toEqual(['kim']);
  });
});
