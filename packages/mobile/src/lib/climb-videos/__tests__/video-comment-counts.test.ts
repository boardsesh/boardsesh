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
