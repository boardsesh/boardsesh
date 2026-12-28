import { predict, type Model } from '@boardsesh/active-holds';

/** Fit a regularised binary classifier. One observation per LED, not per route.
 * The shipped numbers fold the training-set scaling into the coefficients. */
export type Observation = { vector: number[]; lit: boolean };
export function fit(samples: Observation[]): Model {
  const positives = samples.filter((sample) => sample.lit).length;
  if (!positives || positives === samples.length) {
    throw new Error('Need both lit and unlit examples.');
  }
  const size = samples[0].vector.length;
  const mean = Array<number>(size).fill(0);
  const variance = [...mean];
  for (const { vector } of samples) {
    if (vector.length !== size || !vector.every(Number.isFinite)) {
      throw new Error('Invalid LED features.');
    }
    for (let j = 0; j < size; j++) {
      mean[j] += vector[j] / samples.length;
    }
  }
  for (const { vector } of samples) {
    for (let j = 0; j < size; j++) {
      variance[j] += (vector[j] - mean[j]) ** 2 / samples.length;
    }
  }
  const scale = variance.map((spread) => Math.max(0.01, Math.sqrt(spread)));
  const normalised = samples.map(({ vector, lit }) => ({
    vector: vector.map((part, j) => (part - mean[j]) / scale[j]),
    lit,
  }));
  // Lit cells are rare. Give missed positives extra weight without forcing a
  // fixed number of picks. Scores consequently aren't calibrated probabilities.
  const model = { bias: Math.log(positives / (samples.length - positives)), weights: Array<number>(size).fill(0) };
  for (let epoch = 0; epoch < 600; epoch++) {
    const gradient = model.weights.map((weight) => 0.004 * weight);
    let offset = 0;
    for (const { vector, lit } of normalised) {
      const error = ((predict(model, vector) - Number(lit)) * (lit ? 3 : 1)) / samples.length;
      offset += error;
      for (let j = 0; j < size; j++) {
        gradient[j] += error * vector[j];
      }
    }
    model.bias -= 0.5 * offset;
    for (let j = 0; j < size; j++) {
      model.weights[j] -= 0.5 * gradient[j];
    }
  }
  const weights = model.weights.map((weight, j) => weight / scale[j]);
  const bias = weights.reduce((acc, weight, j) => acc - mean[j] * weight, model.bias);
  return { bias, weights };
}
