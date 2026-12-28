import { describe, expect, it } from 'vitest';
import { postViews, videoPosts } from '../video-posts.web';

describe('video posts in the browser app', () => {
  // `useSyncExternalStore` compares snapshots by identity. A new list on each read
  // crashed the app for everyone signed in (React error 185).
  it('answers every store read with the same object', () => {
    expect(videoPosts.leftovers()).toBe(videoPosts.leftovers());
    expect(videoPosts.leftovers()).toEqual([]);
    expect(videoPosts.getState()).toBe(videoPosts.getState());
    expect(postViews.all()).toBe(postViews.all());
  });
});
