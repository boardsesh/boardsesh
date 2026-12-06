import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildGeneratedRecommendationKey, parseGeneratedRecommendationKey } from '../generated-recommendation-key';

describe('generated recommendation key', () => {
  it('round-trips the key the recommendations job writes', () => {
    const key = buildGeneratedRecommendationKey({
      boardType: 'kilter',
      layoutId: 8,
      sizeId: 25,
      angle: 40,
      kind: 'crowd-favorites',
    });
    assert.equal(key, 'kilter:8:25:40:crowd-favorites');
    assert.deepEqual(parseGeneratedRecommendationKey(key), {
      boardType: 'kilter',
      layoutId: 8,
      sizeId: 25,
      angle: 40,
      kind: 'crowd-favorites',
    });
  });

  it('builds byte for byte the key of every cohort playlist already published', () => {
    // The job upserts on this key: a changed key would orphan the old playlist
    // and publish a duplicate. These are the 27 keys stored before the builder.
    const cohorts: Array<[string, number, number, number]> = [
      ['kilter', 8, 17, 40],
      ['kilter', 8, 21, 40],
      ['kilter', 8, 25, 40],
      ['kilter', 8, 25, 45],
      ['kilter', 1, 10, 40],
      ['kilter', 1, 7, 40],
      ['tension', 9, 1, 40],
      ['tension', 10, 6, 40],
      ['tension', 11, 6, 40],
    ];
    const kinds = ['crowd-favorites', 'hidden-gems', 'fresh'];
    for (const [boardType, layoutId, sizeId, angle] of cohorts) {
      for (const kind of kinds) {
        const stored = `${boardType}:${layoutId}:${sizeId}:${angle}:${kind}`;
        assert.equal(buildGeneratedRecommendationKey({ boardType, layoutId, sizeId, angle, kind }), stored);
        assert.deepEqual(parseGeneratedRecommendationKey(stored), { boardType, layoutId, sizeId, angle, kind });
      }
    }
  });

  it('reads a negative angle', () => {
    assert.equal(parseGeneratedRecommendationKey('tension:10:6:-5:fresh')?.angle, -5);
  });

  it('is null for a climber’s playlist and for a key in another shape', () => {
    assert.equal(parseGeneratedRecommendationKey(null), null);
    assert.equal(parseGeneratedRecommendationKey(undefined), null);
    assert.equal(parseGeneratedRecommendationKey(''), null);
    assert.equal(parseGeneratedRecommendationKey('kilter:8:25:40'), null);
    assert.equal(parseGeneratedRecommendationKey('kilter:8:25:40:fresh:extra'), null);
    assert.equal(parseGeneratedRecommendationKey('kilter:8:25:steep:fresh'), null);
    assert.equal(parseGeneratedRecommendationKey('kilter:8:25:40:'), null);
  });
});
