import { describe, expect, it } from 'vitest';
import { parseSmartRecommendationBoard } from '../../../../../src/lib/playlists/smart-recommendation-board';
import { smartPlaylistByType, smartPlaylistHref } from '../../../../../src/lib/smart-playlists';

describe('a recommendation list opened for one board', () => {
  it('has a page for Trending', () => {
    expect(smartPlaylistByType('RECOMMENDED_TRENDING')?.slug).toBe('trending');
  });

  it('carries the board through the route', () => {
    const { params } = smartPlaylistHref('RECOMMENDED_FRESH', 'home', { boardUuid: 'board-1', sizeId: 10, angle: 0 });
    expect(params).toEqual({ type: 'RECOMMENDED_FRESH', source: 'home', boardUuid: 'board-1', sizeId: 10, angle: 0 });
    // The router hands params back as strings.
    expect(parseSmartRecommendationBoard({ boardUuid: 'board-1', sizeId: '10', angle: '0' })).toEqual({
      boardUuid: 'board-1',
      sizeId: 10,
      angle: 0,
    });
  });

  it('has no board without a uuid, and drops a size or angle that is no number', () => {
    expect(parseSmartRecommendationBoard({ sizeId: '10', angle: '40' })).toEqual({});
    expect(parseSmartRecommendationBoard({ boardUuid: 'board-1', sizeId: '', angle: 'steep' })).toEqual({
      boardUuid: 'board-1',
      sizeId: undefined,
      angle: undefined,
    });
  });
});
