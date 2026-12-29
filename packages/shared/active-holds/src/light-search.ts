import { automaticHolds, DEFAULT_THRESHOLD, type Scan } from './detect';

export type LightSignal = Pick<Scan, 'holdId' | 'score'>;

/** Keep weaker signals for ranking without marking every reflection.
 * The three strongest signals may rescue a dim scan only if they have
 * enough combined support. Hand edits bypass this ranking entirely. */
export function lightSearch(cells: readonly LightSignal[], dim: boolean, allowPair = false) {
  const signals = cells
    .filter(({ score }) => Number.isFinite(score) && score > 0 && score <= 1)
    .sort((a, b) => b.score - a.score);
  const selected = automaticHolds(signals, dim ? 0.35 : undefined);
  const strongest = signals.slice(0, 3);
  if (
    selected.size === 0 &&
    strongest.length === 3 &&
    strongest[0].score >= 0.5 &&
    strongest[2].score >= 0.05 &&
    strongest.reduce((sum, signal) => sum + signal.score, 0) >= 1.2
  ) {
    for (const { holdId } of strongest) {
      selected.add(holdId);
    }
  }
  // Only the recording's history can be searched with two strong lights.
  // Looking for dim lights never lowers the threshold for this exception.
  if (allowPair && !selected.size && signals[1]?.score >= DEFAULT_THRESHOLD) {
    selected.add(signals[0].holdId);
    selected.add(signals[1].holdId);
  }
  return { selected, evidence: signals.slice(0, 24) };
}

/** Three of the five strongest signals can identify a climb even if a
 * reflection beats a real light. The remaining scores break close ties. */
export function lightRanking(evidence: readonly LightSignal[]) {
  const anchors = evidence
    .slice(0, 5)
    .filter(({ score }) => score >= 0.05)
    .map(({ holdId }) => holdId);
  const weights: Record<number, number> = {};
  for (const { holdId, score } of evidence) {
    // Offset the log odds for sparse positives and cap the contribution
    // of a single bright spot. Calibrated on the ranking tuning split.
    weights[holdId] = Math.min(10, Math.max(0, 5 + Math.log(score / (1 - score))));
  }
  return { anchors, weights };
}
