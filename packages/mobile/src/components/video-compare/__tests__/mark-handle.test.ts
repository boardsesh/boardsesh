import { describe, expect, it } from 'vitest';
import { markHandle } from '../mark-handle';

describe('markHandle', () => {
  it('reads the handle of a profile', () => {
    expect(markHandle('https://www.instagram.com/sam.climbs/')).toBe('sam.climbs');
    expect(markHandle(`https://www.instagram.com/${'a'.repeat(30)}`)).toBe('a'.repeat(30));
  });

  it('has none for a link to something else, or for no link', () => {
    for (const path of [
      'p/abc',
      'reel/abc',
      'reels/abc',
      'tv/abc',
      'stories/sam/1',
      'Explore/',
      'accounts/login',
      'a'.repeat(31),
    ]) {
      expect(markHandle(`https://www.instagram.com/${path}`)).toBeNull();
    }
    expect(markHandle(null)).toBeNull();
    expect(markHandle(undefined)).toBeNull();
  });
});
