import { expect, it } from 'vite-plus/test';
import { predict } from '@boardsesh/active-holds';
import { fit } from '../fit';

it('folds standardisation into a reusable detector, even with constant columns', () => {
  const examples = [
    { vector: [1, 7], lit: true },
    { vector: [0, 7], lit: false },
  ];
  const model = fit(examples);
  expect(predict(model, [0.9, 7])).toBeGreaterThan(0.7);
  expect(predict(model, [0.1, 7])).toBeLessThan(0.3);
  expect(fit(examples)).toEqual(model);
});
it('rejects single-class and malformed inputs', () => {
  expect(() => fit([])).toThrow();
  expect(() => fit([{ vector: [1], lit: true }])).toThrow();
  expect(() =>
    fit([
      { vector: [1], lit: true },
      { vector: [NaN], lit: false },
    ]),
  ).toThrow();
});
