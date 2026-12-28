type Linear = { weights: number[]; bias: number };
export type Model = Linear & { hidden?: (Linear & { outputWeight: number })[] };

function project({ weights, bias }: Linear, features: number[]): number {
  let sum = bias;
  for (let index = 0; index < weights.length; index++) {
    sum += weights[index] * features[index];
  }
  return sum;
}

// The small training CLI emits a linear model. The catalogue fit adds a
// residual layer to distinguish reflections from actual emitters. Both use
// the same input features, with scaling already folded into the weights.
export function predict(model: Model, features: number[]): number {
  let logit = project(model, features);
  if (model.hidden) {
    for (const unit of model.hidden) {
      logit += unit.outputWeight * Math.max(0, project(unit, features));
    }
  }
  return 1 / (1 + Math.exp(-logit));
}
