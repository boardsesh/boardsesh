import { describe, expect, it } from 'vitest';
import type { ClimbStatsForClimbEntry } from '@boardsesh/graphql/operations/climb-stats-for-angles';
import type { RecentBetaVideo } from '../../../lib/graphql/hooks';
import { climbsOfLinks, gradesOfLinks, linkGradeKey } from '../link-grades';

const link = (boardType: string, climbUuid: string, angle: number | null) =>
  ({ boardType, betaLink: { climb_uuid: climbUuid, angle } }) as unknown as RecentBetaVideo;
const stat = (climbUuid: string, angle: number, difficulty: string | null, ascensionistCount: number) =>
  ({ climbUuid, angle, difficulty, ascensionistCount }) as ClimbStatsForClimbEntry;

describe('the grades of the linked climbs', () => {
  it('are asked for once a climb, by board type, and never for a spray wall', () => {
    const links = [link('kilter', 'b', 40), link('kilter', 'a', 40), link('kilter', 'b', 20)];
    expect(climbsOfLinks([...links, link('tension', 'c', 40), link('spray', 'd', 40)])).toEqual([
      ['kilter', ['a', 'b']],
      ['tension', ['c']],
    ]);
  });

  it('are those of the angle in the video, and of the angle climbed most when it has none', () => {
    const links = [
      link('kilter', 'a', 20),
      link('kilter', 'a', null),
      link('kilter', 'a', 60),
      link('kilter', 'b', 40),
    ];
    const stats = [stat('a', 20, '6a/V3', 5), stat('a', 40, '6c/V5', 90), stat('b', 40, null, 1)];
    const grades = gradesOfLinks(links, new Map([['kilter', stats]]));
    expect(links.map((each) => grades.get(linkGradeKey(each)))).toEqual(['6a/V3', '6c/V5', undefined, undefined]);
  });
});
