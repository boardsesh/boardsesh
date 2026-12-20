import type { Climb, SimilarClimb } from '@boardsesh/shared-schema';
import { formatQuality, formatSends, type TranslateSends } from '../../lib/format-climb-stats';

// Build a Climb stub from a SimilarClimb for queue activation. Mobile-only: web
// links to the canonical climb view, which re-fetches the full climb.
export function buildClimbStub(similar: SimilarClimb, boardType: string): Climb {
  return {
    uuid: similar.uuid,
    layoutId: similar.layoutId,
    boardType,
    name: similar.name ?? '',
    setter_username: similar.setterUsername ?? '',
    frames: similar.frames ?? '',
    angle: similar.angle ?? 0,
    description: '',
    ascensionist_count: similar.ascensionistCount ?? 0,
    difficulty: similar.difficultyName ?? '',
    quality_average: similar.qualityAverage == null ? '' : similar.qualityAverage.toFixed(2),
    stars: 0,
    difficulty_error: '',
    benchmark_difficulty: null,
    // `SimilarClimb.compatibleSizeIds` is non-null but uses the empty array for
    // "no compatibility data" (a legacy row). The `Climb` field spells that as
    // null, and the difference matters: an empty list would otherwise read as
    // "fits nothing" instead of "imposes no constraint".
    compatibleSizeIds: similar.compatibleSizeIds.length > 0 ? similar.compatibleSizeIds : null,
    // Passed through verbatim, including null — the opposite of the line above.
    // `[]` is a climb set under all the default rules and null is a climb whose
    // rules were never recorded, and the Woods drawer says those differently.
    characteristics: similar.characteristics ?? null,
  };
}

// Compose the "setter · ★quality · N sends" byline, skipping null/zero fields.
// Reuses the standardized formatQuality/formatSends helpers; `t` resolves the
// `sends` key in the `climbs` namespace (compacts counts: "1.5k sends").
export function formatByline(similar: SimilarClimb, t: TranslateSends): string {
  const parts: string[] = [];
  if (similar.setterUsername) {
    parts.push(similar.setterUsername);
  }
  if (similar.qualityAverage != null && similar.qualityAverage > 0) {
    parts.push(`${formatQuality(String(similar.qualityAverage))}★`);
  }
  if (similar.ascensionistCount != null && similar.ascensionistCount > 0) {
    parts.push(formatSends(similar.ascensionistCount, t));
  }
  return parts.join(' · ');
}

export type RankedSimilarClimb = {
  climb: SimilarClimb;
  /** Whether the climb fits the viewer's current wall size. */
  compatible: boolean;
};

// Wall-size-compatible climbs first (stable within group), incompatible last — mirrors web.
export function rankBySizeCompatibility(climbs: SimilarClimb[], sizeId: number): RankedSimilarClimb[] {
  const compatible: RankedSimilarClimb[] = [];
  const incompatible: RankedSimilarClimb[] = [];
  for (const climb of climbs) {
    if (climb.compatibleSizeIds.includes(sizeId)) {
      compatible.push({ climb, compatible: true });
    } else {
      incompatible.push({ climb, compatible: false });
    }
  }
  return [...compatible, ...incompatible];
}

// Setters often append a wall size or "(short)" to a variant. Match complete
// names, keeping words such as "shorts" and the climber's displayed title intact.
function versionName(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/\b\d{1,2}\s*[x×]\s*\d{1,2}\b/g, ' ')
    .replace(/[\s()[\]{}_:.,/–—-]+/g, ' ')
    .trim()
    .replace(/ (?:short(?:er)?|tall|long|low)(?: version)?$/, '');
}

/** Rank only hold matches. A name or setter alone never creates a suggestion. */
export function rankSharedClimbSuggestions(source: Climb, candidates: SimilarClimb[]): SimilarClimb[] {
  const sourceName = versionName(source.name);
  const sourceSetter = source.setter_username?.trim().toLowerCase() ?? '';
  return candidates
    .filter((climb) => climb.uuid !== source.uuid && climb.sharedHoldCount > 0 && climb.similarity >= 0.5)
    .map((climb) => {
      const relatedName = sourceName !== '' && versionName(climb.name) === sourceName;
      const sameSetter = sourceSetter !== '' && climb.setterUsername?.trim().toLowerCase() === sourceSetter;
      return { climb, rank: relatedName ? 1 + Number(sameSetter) : 0 };
    })
    .sort((left, right) => right.rank - left.rank || right.climb.similarity - left.climb.similarity)
    .map(({ climb }) => climb);
}
