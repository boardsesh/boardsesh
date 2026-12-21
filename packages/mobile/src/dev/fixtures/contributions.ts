// "Your points" (#8409) story fixtures: a standing and history pages in the
// GraphQL shape, so the stories run the same view model the screen does.
// Climb holds are the story board's real Kilter frames; names are made up.

import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';

/**
 * TEMPORARY, for the shot round (plan section 4, shot 2): how a revoked row
 * shows its lost points. `dash` is option A, the shipped look (a dash beside
 * the "Taken back" pill). `strikethrough` is option B (the points struck
 * through; the accessibility label is the same). Delete this and the
 * `revokedB` story once Marco picks.
 */
export const TEMP_REVOKED_ROW_STYLE_OPTIONS = ['dash', 'strikethrough'] as const;
export type TempRevokedRowStyle = (typeof TEMP_REVOKED_ROW_STYLE_OPTIONS)[number];

function storyClimb(index: number, name: string): NonNullable<ContributionHistoryGroup['climb']> {
  const climb = STORY_CLIMBS[index % STORY_CLIMBS.length]!;
  return {
    uuid: climb.uuid,
    boardType: STORY_BOARD.boardType,
    name,
    frames: climb.frames,
    layoutId: STORY_BOARD.layoutId,
  };
}

function group(overrides: Partial<ContributionHistoryGroup> & Pick<ContributionHistoryGroup, 'period' | 'kind'>) {
  return {
    climb: null,
    unreadableClimb: false,
    boardType: null,
    angle: null,
    count: 1,
    points: 0,
    revoked: false,
    revokeReason: null,
    ...overrides,
  } satisfies ContributionHistoryGroup;
}

const CRIMPY = storyClimb(0, 'Crimpy Boi');
const SLAB = storyClimb(1, 'Slab Daddy');
const UNDERCLING = storyClimb(4, 'Undercling Ave');

export const STORY_STANDING: ContributionStanding = {
  lifetimePoints: 260,
  settingPoints: 176,
  helpPoints: 64,
  communityPoints: 20,
  pointsThisMonth: 48,
  rung: 4,
  rungFloor: 250,
  nextRungAt: 600,
  pointsStartOn: null,
};

const DECEMBER: ContributionHistoryGroup[] = [
  group({ period: '2026-12-18', kind: 'sends', climb: CRIMPY, boardType: 'kilter', angle: 40, count: 3, points: 12 }),
  group({ period: '2026-12-14', kind: 'firstBeta', climb: SLAB, boardType: 'kilter', angle: 35, points: 10 }),
  group({ period: '2026-12-10', kind: 'ratings', count: 4, points: 6 }),
  group({ period: '2026-12', kind: 'referral', count: 2, points: 20 }),
];

/** Shot 1: two months, grouped rows, one rating group and one invite month row. */
export const STORY_POPULATED_GROUPS: ContributionHistoryGroup[] = [
  ...DECEMBER,
  group({
    period: '2026-11-22',
    kind: 'sends',
    climb: UNDERCLING,
    boardType: 'kilter',
    angle: 40,
    count: 5,
    points: 40,
  }),
  group({
    period: '2026-11-09',
    kind: 'sends',
    unreadableClimb: true,
    boardType: 'kilter',
    angle: 45,
    count: 2,
    points: 8,
  }),
  group({ period: '2026-11-03', kind: 'ratings', climb: CRIMPY, boardType: 'kilter', angle: 40, points: 2 }),
];

/** Shot 2: a live month, then a month of points taken back, including the collapsed and the "A climb" rows. */
export const STORY_REVOKED_GROUPS: ContributionHistoryGroup[] = [
  ...DECEMBER,
  group({
    period: '2026-11-22',
    kind: 'sends',
    climb: UNDERCLING,
    boardType: 'kilter',
    angle: 40,
    points: 12,
    revoked: true,
    revokeReason: 'climbHidden',
  }),
  group({
    period: '2026-11-20',
    kind: 'sends',
    climb: SLAB,
    boardType: 'kilter',
    angle: 40,
    count: 14,
    points: 28,
    revoked: true,
    revokeReason: 'corrected',
  }),
  group({
    period: '2026-11-15',
    kind: 'sends',
    unreadableClimb: true,
    boardType: 'kilter',
    angle: 40,
    count: 2,
    points: 6,
    revoked: true,
    revokeReason: 'climbDraft',
  }),
  group({ period: '2026-11-12', kind: 'ratings', count: 2, points: 4, revoked: true, revokeReason: 'sendDeleted' }),
];

/** Shot 3: an account past its first two weeks with nothing earned yet. */
export const STORY_EMPTY_STANDING: ContributionStanding = {
  lifetimePoints: 0,
  settingPoints: 0,
  helpPoints: 0,
  communityPoints: 0,
  pointsThisMonth: 0,
  rung: null,
  rungFloor: null,
  nextRungAt: 10,
  pointsStartOn: null,
};

/** Shot 3: an account in its first two weeks, with a real start date. */
export const STORY_AGE_GATED_STANDING: ContributionStanding = {
  ...STORY_EMPTY_STANDING,
  pointsStartOn: '2027-01-04',
};

/** "Now" for the month headings, so a capture always reads "December" and "November". */
export const STORY_CONTRIBUTIONS_NOW = new Date('2026-12-21T12:00:00Z');
