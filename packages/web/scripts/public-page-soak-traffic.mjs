// The CI corpus has 10,002 paths. A sequence modulo three alone would
// exercise each path as either HTML or Flight for the entire hour.
export function isFlightRequest(sequence, pathCount) {
  const position = sequence % pathCount;
  const lap = Math.floor(sequence / pathCount);
  return (position + lap) % 3 === 0;
}

/** Rejections count as attempted traffic but deliver no climb to a visitor. */
export function renderedRateFraction(statuses, invalidClimbBodies, targetRequests) {
  return ((statuses[200] ?? 0) - invalidClimbBodies) / targetRequests;
}

/** Peak and rejection counters retain incidents between the minute samples. */
export function withinRenderBudget(samples, completed) {
  return (
    samples.at(-1)?.guard?.admitted >= completed &&
    samples.every(
      ({ guard }) => guard?.peakActive <= 16 && !guard.pressure && guard.pressureRejected === 0 && guard.deadline === 0,
    )
  );
}
