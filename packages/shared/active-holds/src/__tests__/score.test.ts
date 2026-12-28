import { describe, expect, it } from 'vitest';
import { diffuseModel } from '../diffuse-model';
import { glowModel } from '../glow-model';
import { model } from '../model';
import { predict, type Model } from '../score';

describe('LED scores', () => {
  it('still accepts linear weights from the local trainer', () => {
    expect(predict({ bias: -2, weights: [1, 2] }, [0, 1])).toBe(0.5);
  });

  it('adds only positive activations to the linear score before the sigmoid', () => {
    const classifier = {
      bias: -1,
      weights: [1, 2],
      hidden: [
        { bias: -3, weights: [2, 1], outputWeight: -0.5 },
        { bias: 1, weights: [-1, -2], outputWeight: 2 },
      ],
    };
    // Linear score 3, rectified activations 2 and 0, final logit 2.
    expect(predict(classifier, [2, 1])).toBeCloseTo(1 / (1 + Math.exp(-2)), 12);
  });

  const models: [string, Model, number][] = [
    ['point', model, 19],
    ['rim', glowModel, 11],
    ['face', diffuseModel, 11],
  ];
  it.each(models)('bundles complete, finite %s weights', (_, classifier, length) => {
    for (const layer of [classifier, ...(classifier.hidden ?? [])]) {
      expect(layer.weights).toHaveLength(length);
      expect([layer.bias, ...layer.weights].every(Number.isFinite)).toBe(true);
    }
    expect(Number.isFinite(predict(classifier, Array<number>(length).fill(0.5)))).toBe(true);
  });
});
