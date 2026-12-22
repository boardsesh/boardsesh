// "Your points" (#8409) story fixtures: a standing and history pages in the
// GraphQL shape, so the stories run the same view model the screen does.
// Climb holds are the story board's real Kilter frames; names are made up.

import { FIRST_RUNG_AT, LIFETIME_PERIOD, rungFor } from '@boardsesh/contribution-points';
import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import type {
  PublicContributionStanding,
  PublicPointsShelfDetail,
  PublicRungPlacement,
} from '../../components/profile/points/public-points-model';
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

/**
 * TEMPORARY, owner decision D1 (profile-integration.md section 5): where a
 * visitor meets another climber's rung. `shelfOnly` is A (the Points shelf
 * after Logbook), `shelfAndLine` is B, the default (A plus "· Rung 6" on
 * their follower line), `shelfAndLineOwn` is C (B plus the run on your own
 * follower line). Delete this, the losing `publicD1*` stories and the losing
 * `PublicRungPlacement` values once Marco picks.
 */
export const TEMP_PUBLIC_RUNG_PLACEMENT_OPTIONS = [
  'shelfOnly',
  'shelfAndLine',
  'shelfAndLineOwn',
] as const satisfies readonly PublicRungPlacement[];
export type TempPublicRungPlacement = (typeof TEMP_PUBLIC_RUNG_PLACEMENT_OPTIONS)[number];

/**
 * TEMPORARY, owner decision D2: what the public shelf row says. `lifetime` is
 * A, the default; `lifetimeAndMonth` is B, adding "310 this month". Delete
 * this, the losing story and the losing `PublicPointsShelfDetail` value once
 * Marco picks.
 */
export const TEMP_PUBLIC_POINTS_DETAIL_OPTIONS = [
  'lifetime',
  'lifetimeAndMonth',
] as const satisfies readonly PublicPointsShelfDetail[];
export type TempPublicPointsDetail = (typeof TEMP_PUBLIC_POINTS_DETAIL_OPTIONS)[number];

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
    periodKind: 'day',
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

/** 260 points: Rung 4 on the provisional ladder, 240 short of Rung 5. */
const STORY_RUNG = rungFor(260);

/**
 * Rung 4 on the provisional ladder; the parts add up to the total.
 * `pointsThisMonth` is December's live groups, as the server counts it: invite
 * points are never in a month (standing.ts), whenever an invite landed.
 */
export const STORY_STANDING: ContributionStanding = {
  lifetimePoints: 260,
  climbingPoints: 150,
  settingPoints: 26,
  helpPoints: 64,
  communityPoints: 20,
  pointsThisMonth: 79,
  rung: STORY_RUNG.rung,
  rungFloor: STORY_RUNG.floor,
  nextRungAt: STORY_RUNG.next,
};

const DECEMBER: ContributionHistoryGroup[] = [
  group({
    period: '2026-12-18',
    kind: 'firstSends',
    climb: CRIMPY,
    boardType: 'kilter',
    angle: 40,
    points: 5,
  }),
  group({ period: '2026-12-16', kind: 'firstSends', count: 4, boardType: 'kilter', angle: 40, points: 20 }),
  group({ period: '2026-12-16', kind: 'strength', count: 3, boardType: 'kilter', angle: 40, points: 9 }),
  group({ period: '2026-12-14', periodKind: 'week', kind: 'activeWeek', points: 5 }),
  group({ period: '2026-12-14', kind: 'betaWanted', climb: SLAB, boardType: 'kilter', angle: 35, points: 30 }),
  group({ period: '2026-12-10', kind: 'ratingQuality', count: 4, points: 10 }),
];

/** Invite points are lifetime groups, never dated: the server sends them first on page 1. */
const INVITES_STARTED = group({
  period: LIFETIME_PERIOD,
  periodKind: 'all',
  kind: 'referralActivation',
  count: 2,
  points: 20,
});

/** An invite that no longer counts: its points come back off in the same lifetime section. */
const INVITE_TAKEN_BACK = group({
  period: LIFETIME_PERIOD,
  periodKind: 'all',
  kind: 'referralActivation',
  points: 10,
  revoked: true,
  revokeReason: 'inviteRemoved',
});

/** Shot 1: invites "All time", then two months: climbing, a first send, beta, stars and setting. */
export const STORY_POPULATED_GROUPS: ContributionHistoryGroup[] = [
  INVITES_STARTED,
  ...DECEMBER,
  group({
    period: '2026-11-22',
    kind: 'settingEarly',
    climb: UNDERCLING,
    boardType: 'kilter',
    angle: 40,
    count: 5,
    points: 15,
  }),
  group({
    period: '2026-11-09',
    kind: 'settingLater',
    unreadableClimb: true,
    boardType: 'kilter',
    angle: 45,
    count: 8,
    points: 8,
  }),
  group({ period: '2026-11-03', kind: 'ratingGrade', climb: CRIMPY, boardType: 'kilter', angle: 40, points: 3 }),
];

/**
 * Shot 2: an invite taken back, a live month, then a month of points taken
 * back, including the collapsed and the "A climb" rows.
 */
export const STORY_REVOKED_GROUPS: ContributionHistoryGroup[] = [
  INVITES_STARTED,
  INVITE_TAKEN_BACK,
  ...DECEMBER,
  group({
    period: '2026-11-22',
    kind: 'betaFirst',
    climb: UNDERCLING,
    boardType: 'kilter',
    angle: 40,
    points: 20,
    revoked: true,
    revokeReason: 'climbHidden',
  }),
  group({
    period: '2026-11-20',
    kind: 'settingEarly',
    climb: SLAB,
    boardType: 'kilter',
    angle: 40,
    count: 10,
    points: 30,
    revoked: true,
    revokeReason: 'corrected',
  }),
  group({
    period: '2026-11-15',
    kind: 'settingLater',
    unreadableClimb: true,
    boardType: 'kilter',
    angle: 40,
    count: 2,
    points: 2,
    revoked: true,
    revokeReason: 'climbDraft',
  }),
  group({
    period: '2026-11-12',
    kind: 'ratingQuality',
    count: 2,
    points: 4,
    revoked: true,
    revokeReason: 'sendDeleted',
  }),
];

/** Shot 3: nothing earned yet, below the first rung. */
export const STORY_EMPTY_STANDING: ContributionStanding = {
  lifetimePoints: 0,
  climbingPoints: 0,
  settingPoints: 0,
  helpPoints: 0,
  communityPoints: 0,
  pointsThisMonth: 0,
  rung: null,
  rungFloor: null,
  nextRungAt: FIRST_RUNG_AT,
};

/** Below the first rung with a few points: "12 points · 13 to go". */
export const STORY_NEW_CLIMBER_STANDING: ContributionStanding = {
  ...STORY_EMPTY_STANDING,
  lifetimePoints: 12,
  climbingPoints: 7,
  helpPoints: 5,
  pointsThisMonth: 12,
};

/** Priya, the public profile fixture: 1,240 points is Rung 6 on the provisional ladder. */
export const STORY_PUBLIC_STANDING: PublicContributionStanding = {
  rung: rungFor(1240).rung ?? 0,
  lifetimePoints: 1240,
};
/** Priya's December, for D2 B only: the backend serves it only if Marco picks B. */
export const STORY_PUBLIC_POINTS_THIS_MONTH = 310;

/** "Now" for the month headings, so a capture always reads "December" and "November". */
export const STORY_CONTRIBUTIONS_NOW = new Date('2026-12-21T12:00:00Z');
