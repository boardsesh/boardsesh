export type Model = { weights: number[]; bias: number };

export function predict({ weights, bias }: Model, features: number[]): number {
  const logit = weights.reduce((sum, weight, index) => sum + weight * features[index], bias);
  return 1 / (1 + Math.exp(-logit));
}
