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
