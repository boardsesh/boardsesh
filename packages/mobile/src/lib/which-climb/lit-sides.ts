import type { LitCandidate } from '../../db/queries/lit-hold-candidates';

// A reflection needs stronger support to displace a result as filmed.
// Four is less than one typical marked hold in the light ranking.
const MIRROR_PENALTY = 4;

/** Both inputs are already ordered by exact match and support, then by
 * position count, popularity and UUID. Keep that order within each side. */
export function mergeLitSides(filmed: readonly LitCandidate[], mirrored: readonly LitCandidate[]) {
  const ranked = [
    ...filmed.map((candidate) => ({ ...candidate, reflected: false })),
    ...mirrored.map((candidate) => ({ ...candidate, reflected: true })),
  ];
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
