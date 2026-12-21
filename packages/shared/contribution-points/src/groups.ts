/**
 * The group DAG (plan 5.4) as data. A fact change dirties every group whose
 * candidate rows read that fact; the worker replans each dirtied group whole.
 * Keys are what `contribution_dirty.group_key` stores.
 *
 * One addition to the plan's table: `poster_day`. The first-beta daily cap
 * spans climbs, so a first beta appearing or going on one climb can move
 * the same poster's first on another climb that day.
 */
import { compareKeys, utcDay } from './time';

export type ContributionGroupType = 'climb' | 'sender' | 'climb_angle' | 'rater_day' | 'poster_day' | 'referral';

export type ParsedGroupKey =
  | { type: 'climb'; boardType: string; climbUuid: string }
  | { type: 'sender'; userId: string }
  | { type: 'climb_angle'; boardType: string; climbUuid: string; angle: number }
  | { type: 'rater_day'; userId: string; day: string }
  | { type: 'poster_day'; userId: string; day: string }
  | { type: 'referral'; userId: string };

export function climbGroupKey(boardType: string, climbUuid: string): string {
  return `climb:${boardType}:${climbUuid}`;
}

export function senderGroupKey(userId: string): string {
  return `sender:${userId}`;
}

export function climbAngleGroupKey(boardType: string, climbUuid: string, angle: number): string {
  return `climb-angle:${boardType}:${climbUuid}:${angle}`;
}

export function raterDayGroupKey(userId: string, day: string): string {
  return `rater:${userId}:${day}`;
}

export function posterDayGroupKey(userId: string, day: string): string {
  return `poster:${userId}:${day}`;
}

/** Keyed by the referred account, as `enqueueContributionReplan` writes it; the worker replans that inviter. */
export function referralGroupKey(userId: string): string {
  return `referral:${userId}`;
}

const DAY_SUFFIX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

/** Decode a `contribution_dirty.group_key`. Null for a key no version of this package wrote. */
export function parseGroupKey(groupKey: string): ParsedGroupKey | null {
  const separator = groupKey.indexOf(':');
  const prefix = groupKey.slice(0, separator);
  const rest = groupKey.slice(separator + 1);
  if (separator <= 0 || rest.length === 0) {
    return null;
  }
  const parts = rest.split(':');
  const dayMatch = DAY_SUFFIX.exec(rest);
  switch (prefix) {
    case 'climb':
      return parts.length === 2 ? { type: 'climb', boardType: parts[0], climbUuid: parts[1] } : null;
    case 'climb-angle': {
      const angle = Number(parts[2]);
      return parts.length === 3 && Number.isInteger(angle)
        ? { type: 'climb_angle', boardType: parts[0], climbUuid: parts[1], angle }
        : null;
    }
    case 'sender':
      return { type: 'sender', userId: rest };
    case 'referral':
      return { type: 'referral', userId: rest };
    case 'rater':
      return dayMatch ? { type: 'rater_day', userId: dayMatch[1], day: dayMatch[2] } : null;
    case 'poster':
      return dayMatch ? { type: 'poster_day', userId: dayMatch[1], day: dayMatch[2] } : null;
    default:
      return null;
  }
}

/** A poster and the server UTC day of one of their verified beta rows on a climb. */
export type PosterDay = { userId: string; day: string };

/** A change to a fact the planners read, with the context the worker looked up to expand it. */
export type ContributionFactChange =
  | {
      /** A native send saved, edited, deleted, or its audience changed. */
      type: 'tick';
      userId: string;
      boardType: string;
      climbUuid: string;
      /** The angle after the change (before it, for a delete). */
      angle: number;
      /** The angle before an edit that moved it; the old climb-angle's scarcity counted this send. */
      previousAngle?: number;
      createdAt: Date;
      /** True when the tick carries stars before or after the change. */
      rated: boolean;
      /**
       * Every poster with a verified beta row on the climb, before and after the
       * change. The tick's audience feeds `isBetaVisible`, so hiding the owner's
       * send can hand first beta to another poster and shift their daily cap.
       */
      betaPosterDays: readonly PosterDay[];
    }
  | {
      /** The climb hidden or unhidden, back to draft or republished. */
      type: 'climb_state';
      boardType: string;
      climbUuid: string;
      senderIds: readonly string[];
      ratedAngles: readonly number[];
      betaPosterDays: readonly PosterDay[];
    }
  | {
      /** A beta row inserted, removed, its audience changed, or an Aurora beta row synced. */
      type: 'beta';
      boardType: string;
      climbUuid: string;
      /** Every poster with a beta row on the climb, before and after the change. */
      betaPosterDays: readonly PosterDay[];
    }
  | {
      /** A setter's account deleted: every sender of their climbs loses a diversity setter. */
      type: 'setter_deleted';
      senderIds: readonly string[];
    }
  | {
      /** A `referrals` row changed. */
      type: 'referral';
      referredUserId: string;
    }
  | {
      /** An invitee's live qualifying rows changed in this pass. */
      type: 'invitee_rows';
      userId: string;
    };

export type ContributionChangeType = ContributionFactChange['type'];

type ChangeOf<Type extends ContributionChangeType> = Extract<ContributionFactChange, { type: Type }>;

export type ContributionGroupEdge<Type extends ContributionChangeType> = {
  group: ContributionGroupType;
  /** Which candidate rows of the group read the changed fact. */
  reads: string;
  keys: (change: ChangeOf<Type>) => string[];
};

export const CONTRIBUTION_GROUP_DAG: { [Type in ContributionChangeType]: readonly ContributionGroupEdge<Type>[] } = {
  tick: [
    {
      group: 'climb',
      reads: "every sender's setting rows on the climb (early rank) and its first beta (own send)",
      keys: (change) => [climbGroupKey(change.boardType, change.climbUuid)],
    },
    {
      group: 'sender',
      reads: "the sender's setting rows everywhere (catch-up, diversity, pair caps)",
      keys: (change) => [senderGroupKey(change.userId)],
    },
    {
      group: 'climb_angle',
      reads: "every rater's rating rows there, at the old and new angle (scarcity counts rated sends)",
      keys: (change) =>
        change.rated
          ? [change.angle, change.previousAngle ?? change.angle].map((angle) =>
              climbAngleGroupKey(change.boardType, change.climbUuid, angle),
            )
          : [],
    },
    {
      group: 'rater_day',
      reads: "the rater's rating rows from that day through the 20th rated send after it",
      keys: (change) => (change.rated ? [raterDayGroupKey(change.userId, utcDay(change.createdAt))] : []),
    },
    {
      group: 'poster_day',
      reads: "each poster's other firsts that day (own send and audience pick the first; the daily cap)",
      keys: (change) => change.betaPosterDays.map((posterDay) => posterDayGroupKey(posterDay.userId, posterDay.day)),
    },
  ],
  climb_state: [
    {
      group: 'climb',
      reads: 'every setting row on the climb and its first beta (climb filter)',
      keys: (change) => [climbGroupKey(change.boardType, change.climbUuid)],
    },
    {
      group: 'sender',
      reads: "each sender's other climbs by the same setter (pair caps)",
      keys: (change) => change.senderIds.map(senderGroupKey),
    },
    {
      group: 'climb_angle',
      reads: 'every rating row on the climb (climb filter)',
      keys: (change) =>
        change.ratedAngles.map((angle) => climbAngleGroupKey(change.boardType, change.climbUuid, angle)),
    },
    {
      group: 'poster_day',
      reads: "each poster's other firsts that day (the daily cap)",
      keys: (change) => change.betaPosterDays.map((posterDay) => posterDayGroupKey(posterDay.userId, posterDay.day)),
    },
  ],
  beta: [
    {
      group: 'climb',
      reads: "the climb's first beta",
      keys: (change) => [climbGroupKey(change.boardType, change.climbUuid)],
    },
    {
      group: 'poster_day',
      reads: "each poster's other firsts that day (the daily cap)",
      keys: (change) => change.betaPosterDays.map((posterDay) => posterDayGroupKey(posterDay.userId, posterDay.day)),
    },
  ],
  setter_deleted: [
    {
      group: 'sender',
      reads: "each sender's diversity count and setting rows",
      keys: (change) => change.senderIds.map(senderGroupKey),
    },
  ],
  referral: [
    {
      group: 'referral',
      reads: "the inviter's referral rows (floor, vesting, monthly cap)",
      keys: (change) => [referralGroupKey(change.referredUserId)],
    },
  ],
  invitee_rows: [
    {
      group: 'referral',
      reads: "the inviter's referral row for this invitee",
      keys: (change) => [referralGroupKey(change.userId)],
    },
  ],
};

function edgesFor<Type extends ContributionChangeType>(change: ChangeOf<Type>): readonly ContributionGroupEdge<Type>[] {
  return CONTRIBUTION_GROUP_DAG[change.type as Type];
}

/** Every group key a change dirties, sorted and unique. */
export function expandChange(change: ContributionFactChange): string[] {
  const groupKeys = new Set(edgesFor(change).flatMap((edge) => edge.keys(change)));
  return [...groupKeys].sort(compareKeys);
}
