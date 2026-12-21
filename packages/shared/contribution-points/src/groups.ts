/**
 * The group DAG (`science-alignment.md` section 6) as data. Every capped
 * family is planned per (earner, bucket): those are the bucket groups. A fact
 * change dirties expansion keys; the worker turns each into bucket keys by
 * reading the facts as they stand before and after the change
 * (`group-expansions.ts` holds the pure parts). Keys are what
 * `contribution_dirty.group_key` stores.
 */
import {
  climbOfSourceId,
  kindFamilyOf,
  parseWeekSourceId,
  type ContributionKind,
  type ContributionKindFamily,
} from './kinds';
import { parseReferralBlock } from './referral-blocks';
import { compareKeys, isIsoWeek } from './time';

/** Bucket groups: one planner run each, over one earner's rows of one family in one bucket. */
export type BucketGroupType = 'climber_week' | 'rater_week' | 'setter_week' | 'poster_week' | 'referral_cohort';

/** Expansion keys: never planned themselves; the worker expands them into bucket keys. */
export type ExpansionGroupType =
  | 'climber_climb'
  | 'rater_climb_angle'
  | 'climb_angle'
  | 'setter_climb'
  | 'poster_climb'
  | 'referral'
  | 'grade'
  | 'canon'
  | 'climb_state';

export type ContributionGroupType = BucketGroupType | ExpansionGroupType;

/** The kind family each bucket group plans. */
export const BUCKET_GROUP_FAMILIES: Record<BucketGroupType, ContributionKindFamily> = {
  climber_week: 'climbing',
  rater_week: 'rating',
  setter_week: 'setting',
  poster_week: 'beta',
  referral_cohort: 'referral',
};

export type ParsedGroupKey =
  | { type: BucketGroupType; userId: string; bucket: string }
  | { type: 'climber_climb'; userId: string; boardType: string; climbUuid: string }
  | { type: 'rater_climb_angle'; userId: string; boardType: string; climbUuid: string; angle: number }
  | { type: 'climb_angle' | 'grade'; boardType: string; climbUuid: string; angle: number }
  | { type: 'setter_climb' | 'canon' | 'climb_state'; boardType: string; climbUuid: string }
  | { type: 'poster_climb'; boardType: string; climbUuid: string; userId: string | null }
  | { type: 'referral'; userId: string };

export function bucketGroupKey(type: BucketGroupType, userId: string, bucket: string): string {
  return `${type}:${userId}:${bucket}`;
}

export const climberWeekGroupKey = (userId: string, week: string) => bucketGroupKey('climber_week', userId, week);
export const raterWeekGroupKey = (userId: string, week: string) => bucketGroupKey('rater_week', userId, week);
export const setterWeekGroupKey = (userId: string, week: string) => bucketGroupKey('setter_week', userId, week);
export const posterWeekGroupKey = (userId: string, week: string) => bucketGroupKey('poster_week', userId, week);
export const referralCohortGroupKey = (userId: string, month: string) =>
  bucketGroupKey('referral_cohort', userId, month);

export function climberClimbGroupKey(userId: string, boardType: string, climbUuid: string): string {
  return `climber_climb:${userId}:${boardType}:${climbUuid}`;
}

export function raterClimbAngleGroupKey(userId: string, boardType: string, climbUuid: string, angle: number): string {
  return `rater_climb_angle:${userId}:${boardType}:${climbUuid}:${angle}`;
}

export function climbAngleGroupKey(boardType: string, climbUuid: string, angle: number): string {
  return `climb_angle:${boardType}:${climbUuid}:${angle}`;
}

export function setterClimbGroupKey(boardType: string, climbUuid: string): string {
  return `setter_climb:${boardType}:${climbUuid}`;
}

/** Every poster's rows on the climb, or only `userId`'s (a veto frees a slot in that poster's weeks only). */
export function posterClimbGroupKey(boardType: string, climbUuid: string, userId?: string): string {
  return userId === undefined
    ? `poster_climb:${boardType}:${climbUuid}`
    : `poster_climb:${boardType}:${climbUuid}:${userId}`;
}

/** Keyed by the referred account, as Codex's writers enqueue it; the worker finds the inviter and month. */
export function referralGroupKey(referredUserId: string): string {
  return `referral:${referredUserId}`;
}

/** Written by the grade triggers when a climb-angle's `grade_bonus` or `grade_source` changes. */
export function gradeGroupKey(boardType: string, climbUuid: string, angle: number): string {
  return `grade:${boardType}:${climbUuid}:${angle}`;
}

/** Written by the alias trigger for the old and new resolved canonical climb. */
export function canonGroupKey(boardType: string, canonicalClimbUuid: string): string {
  return `canon:${boardType}:${canonicalClimbUuid}`;
}

export function climbStateGroupKey(boardType: string, climbUuid: string): string {
  return `climb_state:${boardType}:${climbUuid}`;
}

const MONTH = /^\d{4}-\d{2}$/;
const BUCKET_SUFFIX = /^(.+):([^:]+)$/;

function parseAngle(candidate: string | undefined): number | null {
  const angle = Number(candidate);
  return candidate !== undefined && candidate !== '' && Number.isInteger(angle) ? angle : null;
}

function parseBucketKey(type: BucketGroupType, rest: string): ParsedGroupKey | null {
  const match = BUCKET_SUFFIX.exec(rest);
  if (!match) {
    return null;
  }
  const [, userId, bucket] = match;
  const valid = type === 'referral_cohort' ? MONTH.test(bucket) : isIsoWeek(bucket);
  return valid ? { type, userId, bucket } : null;
}

/** `rest` ends with `board:climb` (and `:angle` when `withAngle`); anything before is the user. */
function splitClimbTail(rest: string, withAngle: boolean) {
  const parts = rest.split(':');
  const tail = withAngle ? 3 : 2;
  if (parts.length < tail) {
    return null;
  }
  const [boardType, climbUuid, angleText] = parts.slice(parts.length - tail);
  const angle = withAngle ? parseAngle(angleText) : 0;
  if (!boardType || !climbUuid || angle === null) {
    return null;
  }
  return { userId: parts.slice(0, parts.length - tail).join(':'), boardType, climbUuid, angle };
}

/** Decode a `contribution_dirty.group_key`. Null for a key this version doesn't read. */
export function parseGroupKey(groupKey: string): ParsedGroupKey | null {
  const separator = groupKey.indexOf(':');
  const type = groupKey.slice(0, separator);
  const rest = groupKey.slice(separator + 1);
  if (separator <= 0 || rest.length === 0) {
    return null;
  }
  if (type in BUCKET_GROUP_FAMILIES) {
    return parseBucketKey(type as BucketGroupType, rest);
  }
  const parts = rest.split(':');
  switch (type) {
    case 'climber_climb':
    case 'rater_climb_angle': {
      const climb = splitClimbTail(rest, type === 'rater_climb_angle');
      if (!climb?.userId) {
        return null;
      }
      return type === 'climber_climb'
        ? { type, userId: climb.userId, boardType: climb.boardType, climbUuid: climb.climbUuid }
        : { type, ...climb };
    }
    case 'climb_angle':
    case 'grade': {
      const angle = parseAngle(parts[2]);
      return parts.length === 3 && angle !== null ? { type, boardType: parts[0], climbUuid: parts[1], angle } : null;
    }
    case 'setter_climb':
    case 'canon':
    case 'climb_state':
      return parts.length === 2 && parts[0] && parts[1] ? { type, boardType: parts[0], climbUuid: parts[1] } : null;
    case 'poster_climb':
      return parts.length >= 2 && parts[0] && parts[1]
        ? { type, boardType: parts[0], climbUuid: parts[1], userId: parts.length > 2 ? parts.slice(2).join(':') : null }
        : null;
    case 'referral':
      return { type, userId: rest };
    default:
      return null;
  }
}

/** The ledger scope of a bucket group: the earner's rows of the family with that bucket. */
export function bucketGroupScope(parsed: ParsedGroupKey) {
  if (!(parsed.type in BUCKET_GROUP_FAMILIES) || !('bucket' in parsed)) {
    return null;
  }
  return {
    userId: parsed.userId,
    family: BUCKET_GROUP_FAMILIES[parsed.type as BucketGroupType],
    bucket: parsed.bucket,
  };
}

/** One side (before or after) of a tick fact change. */
export type TickChangeSide = {
  userId: string;
  boardType: string;
  canonicalClimbUuid: string;
  angle: number;
  createdAt: Date;
  climbedAt: Date;
  tickId: number;
  /** `quality IS NOT NULL OR difficulty IS NOT NULL`. */
  rated: boolean;
};

/** A change to a fact the planners read, as the worker describes it. */
export type ContributionFactChange =
  | {
      /** A fact inserted (no `before`), edited, deleted (no `after`), or its audience changed. */
      type: 'tick';
      before: TickChangeSide | null;
      after: TickChangeSide | null;
      /** The Boardsesh author of the climb, null for a catalog climb. */
      setterId: string | null;
    }
  | {
      /** A beta row inserted, removed, listed or unlisted, its audience changed, or an Aurora row synced. */
      type: 'beta';
      boardType: string;
      canonicalClimbUuid: string;
    }
  | {
      /** The climb hidden, drafted or unlisted, or the reverse. */
      type: 'climb_state';
      boardType: string;
      canonicalClimbUuid: string;
    }
  | { type: 'referral'; referredUserId: string }
  | { type: 'veto'; userId: string; kind: ContributionKind; sourceId: string };

export type ContributionChangeType = ContributionFactChange['type'];

type ChangeOf<Type extends ContributionChangeType> = Extract<ContributionFactChange, { type: Type }>;

export type ContributionGroupEdge<Type extends ContributionChangeType> = {
  /** The groups the edge's keys can name. */
  groups: readonly ContributionGroupType[];
  /** Which candidate rows the change can move. */
  reads: string;
  keys: (change: ChangeOf<Type>) => string[];
};

function sidesOf(change: ChangeOf<'tick'>): TickChangeSide[] {
  return [change.before, change.after].filter((side): side is TickChangeSide => side !== null);
}

/**
 * The keys a veto dirties: only the earner's buckets that held the vetoed
 * candidate, since a veto frees a cap slot and nothing else (1.4).
 */
export function vetoReplanKeys(userId: string, kind: ContributionKind, sourceId: string): string[] {
  const family = kindFamilyOf(kind);
  const climb = climbOfSourceId(sourceId);
  switch (family) {
    case 'climbing': {
      if (kind === 'climb_participation') {
        const week = parseWeekSourceId(sourceId);
        return week ? [climberWeekGroupKey(userId, week)] : [];
      }
      return climb ? [climberClimbGroupKey(userId, climb.boardType, climb.climbUuid)] : [];
    }
    case 'rating': {
      const angle = parseAngle(sourceId.split(':')[2]);
      return climb && angle !== null ? [raterClimbAngleGroupKey(userId, climb.boardType, climb.climbUuid, angle)] : [];
    }
    case 'beta':
      return climb ? [posterClimbGroupKey(climb.boardType, climb.climbUuid, userId)] : [];
    case 'setting':
      return climb ? [setterClimbGroupKey(climb.boardType, climb.climbUuid)] : [];
    case 'referral': {
      // A block names a cohort or every cohort of the inviter; the inviter-wide
      // block's caller enqueues the inviter's cohorts (referral-veto.ts).
      const block = parseReferralBlock(sourceId);
      if (block) {
        return block.type === 'cohort' ? [referralCohortGroupKey(userId, block.month)] : [];
      }
      return [referralGroupKey(sourceId)];
    }
    default:
      return [];
  }
}

export const CONTRIBUTION_GROUP_DAG: { [Type in ContributionChangeType]: readonly ContributionGroupEdge<Type>[] } = {
  tick: [
    {
      groups: ['climber_climb'],
      reads: "which of the climber's sends on the climb is first, and so its week",
      keys: (change) =>
        sidesOf(change).map((side) => climberClimbGroupKey(side.userId, side.boardType, side.canonicalClimbUuid)),
    },
    {
      groups: ['rater_climb_angle'],
      reads: "the rater's bundle at the old and new angle: its opportunity and fields",
      keys: (change) =>
        sidesOf(change).map((side) =>
          raterClimbAngleGroupKey(side.userId, side.boardType, side.canonicalClimbUuid, side.angle),
        ),
    },
    {
      groups: ['climb_angle'],
      reads: "other raters' scarcity at the old and new angle",
      keys: (change) =>
        sidesOf(change).some((side) => side.rated)
          ? sidesOf(change).map((side) => climbAngleGroupKey(side.boardType, side.canonicalClimbUuid, side.angle))
          : [],
    },
    {
      groups: ['setter_climb'],
      reads: "the climb's sender ranks",
      keys: (change) =>
        change.setterId === null
          ? []
          : sidesOf(change).map((side) => setterClimbGroupKey(side.boardType, side.canonicalClimbUuid)),
    },
    {
      groups: ['poster_climb'],
      reads: 'the wanted sender count of every beta row on the climb',
      keys: (change) => sidesOf(change).map((side) => posterClimbGroupKey(side.boardType, side.canonicalClimbUuid)),
    },
  ],
  beta: [
    {
      groups: ['poster_climb'],
      reads: 'which row is first and every poster weekly cap on the climb',
      keys: (change) => [posterClimbGroupKey(change.boardType, change.canonicalClimbUuid)],
    },
  ],
  climb_state: [
    {
      groups: ['climb_state'],
      reads: 'every row on the climb, expanded in pages',
      keys: (change) => [climbStateGroupKey(change.boardType, change.canonicalClimbUuid)],
    },
  ],
  referral: [
    {
      groups: ['referral'],
      reads: "the inviter's cohort slots",
      keys: (change) => [referralGroupKey(change.referredUserId)],
    },
  ],
  veto: [
    {
      groups: ['climber_week', 'climber_climb', 'rater_climb_angle', 'poster_climb', 'setter_climb', 'referral'],
      reads: "the earner's buckets that held the vetoed candidate",
      keys: (change) => vetoReplanKeys(change.userId, change.kind, change.sourceId),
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
