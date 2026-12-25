import { describe, expect, it, vi } from 'vitest';
import { createVideoCommentCounts } from '../video-comment-counts';

describe('videoCommentCounts', () => {
  it('counts at once, and back when it failed', () => {
    const counts = createVideoCommentCounts();
    const heard = vi.fn();
    counts.subscribe(heard);
    const written = counts.change('v', 1, 4);
    expect(counts.get('v')).toBe(5);
    written(false);
    expect(counts.get('v')).toBe(4);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('keeps two at once apart', () => {
    const counts = createVideoCommentCounts();
    const written = counts.change('v', 1, 4);
    const removed = counts.change('v', -1, 4);
    expect(counts.get('v')).toBe(4);
    written(false);
    expect(counts.get('v')).toBe(3);
    removed(true);
    expect(counts.get('v')).toBe(3);
    // Answered twice is answered once.
    removed(true);
    expect(counts.get('v')).toBe(3);
  });

  it('goes with a newer list, and not with one from before the answer', () => {
    const counts = createVideoCommentCounts();
    const askedBefore = counts.now();
    counts.change('v', 1, 4)(true);
    counts.hear([{ id: 'v', commentCount: 4 }], askedBefore);
    expect(counts.get('v')).toBe(5);
    counts.hear([{ id: 'v', commentCount: 9 }], counts.now());
    expect(counts.get('v')).toBe(9);
    // A server without the field.
    counts.hear([{ id: 'v' }], counts.now());
    expect(counts.get('v')).toBe(0);
  });

  it('follows a refreshed list for a video nobody touched here, and tells the screens once', () => {
    const counts = createVideoCommentCounts();
    const heard = vi.fn();
    counts.subscribe(heard);
    const rows = [
      { id: 'v', commentCount: 4 },
      { id: 'w', commentCount: 2 },
    ];
    counts.hear(rows, counts.now());
    expect([counts.get('v'), counts.get('w'), heard.mock.calls.length]).toEqual([4, 2, 1]);
    counts.hear(rows, counts.now());
    expect(heard).toHaveBeenCalledTimes(1);
    counts.hear([{ id: 'v', commentCount: 6 }], counts.now());
    expect(counts.get('v')).toBe(6);
  });

  it('goes with the list that was asked for last, whichever comes first', () => {
    const counts = createVideoCommentCounts();
    const [first, second] = [counts.now(), counts.now()];
    counts.hear([{ id: 'v', commentCount: 6 }], second);
    counts.hear([{ id: 'v', commentCount: 4 }], first);
    expect(counts.get('v')).toBe(6);
  });

  it('lets no list in while something is on its way', () => {
    const counts = createVideoCommentCounts();
    const written = counts.change('v', 1, 4);
    counts.hear([{ id: 'v', commentCount: 5 }], counts.now());
    expect(counts.get('v')).toBe(5);
    written(true);
    expect(counts.get('v')).toBe(5);
  });

  it('knows nothing of the next account, and never goes below nothing', () => {
    const counts = createVideoCommentCounts();
    const removed = counts.change('v', -3, 1);
    expect(counts.get('v')).toBe(0);
    counts.clear();
    expect(counts.get('v')).toBeUndefined();
    removed(true);
    expect(counts.get('v')).toBeUndefined();
  });
});
