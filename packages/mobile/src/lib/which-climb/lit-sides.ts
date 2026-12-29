import type { LitCandidate } from '../../db/queries/lit-hold-candidates';

// A reflection needs stronger support to displace a result as filmed.
// Four is less than one typical marked hold in the light ranking.
const MIRROR_PENALTY = 4;

/** Resolve eligibility across both orientations and recording history.
 * The SQL tie breakers still apply within each list. */
export function mergeLitSides(filmed: readonly LitCandidate[], mirrored: readonly LitCandidate[]) {
  const candidates = [
    ...filmed.map((candidate) => ({ ...candidate, reflected: false })),
    ...mirrored.map((candidate) => ({ ...candidate, reflected: true })),
  ];
  // A normal result anywhere keeps the entire original list intact.
  const regular = candidates.filter(({ fallback }) => !fallback);
  const ranked = regular.length ? regular : candidates;
  const score = (candidate: (typeof ranked)[number]) =>
    candidate.supportScore - (candidate.reflected ? MIRROR_PENALTY : 0);
  ranked.sort((a, b) => b.sameHolds - a.sameHolds || score(b) - score(a));
  const used = new Set<string>();
  return ranked
    .filter(({ uuid }) => {
      if (used.has(uuid)) {
        return false;
      }
      used.add(uuid);
      return true;
    })
    .slice(0, 5);
}
