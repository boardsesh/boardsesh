import type { ClimbStatsForClimbEntry } from '@boardsesh/graphql/operations/climb-stats-for-angles';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';

/** The grade of the climb in each link, as the server names it, by `linkGradeKey`. */
export type LinkGrades = ReadonlyMap<string, string>;

/** One climb can be in two links, at another angle and so with another grade. */
export const linkGradeKey = ({ boardType, betaLink }: RecentBetaVideo): string =>
  `${boardType} ${betaLink.climb_uuid} ${betaLink.angle ?? ''}`;

/** The climbs to ask about, by board type: the server answers one type at a time. */
export function climbsOfLinks(links: readonly RecentBetaVideo[]): [boardType: string, climbUuids: string[]][] {
  const climbs = new Map<string, Set<string>>();
  for (const { boardType, betaLink } of links) {
    // A spray wall's grades aren't among these.
    if (boardType && boardType !== 'spray' && betaLink.climb_uuid) {
      climbs.set(boardType, (climbs.get(boardType) ?? new Set()).add(betaLink.climb_uuid));
    }
  }
  return [...climbs].map(([boardType, uuids]) => [boardType, [...uuids].sort()]);
}

/** The grade at the video's angle. A link without an angle gets the one of the angle climbed most. */
export function gradesOfLinks(
  links: readonly RecentBetaVideo[],
  stats: ReadonlyMap<string, readonly ClimbStatsForClimbEntry[]>,
): LinkGrades {
  const grades = new Map<string, string>();
  for (const link of links) {
    const { climb_uuid: climbUuid, angle } = link.betaLink;
    const graded = (stats.get(link.boardType ?? '') ?? []).filter(
      (entry) => entry.climbUuid === climbUuid && entry.difficulty,
    );
    const isWanted = angle == null ? () => true : (entry: ClimbStatsForClimbEntry) => entry.angle === angle;
    const [entry] = graded
      .filter(isWanted)
      .sort((one, other) => (other.ascensionistCount ?? 0) - (one.ascensionistCount ?? 0));
    if (entry?.difficulty) {
      grades.set(linkGradeKey(link), entry.difficulty);
    }
  }
  return grades;
}
