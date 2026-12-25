/** Fact builders for the guard and planner tests. Each test flips one fact from these defaults. */
import type { BetaFact, ClimbFact, ClimbGrade, DesiredRow, ReferralFact, TickFact } from '../types';

/** Wednesday 10 June 2026, 12:00 UTC: ISO week 2026-W24 (Monday 8 June). */
export const NOON = new Date('2026-06-10T12:00:00Z');
export const NOON_WEEK = '2026-W24';

export function minutesAfter(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * 60_000);
}

export function daysAfter(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 86_400_000);
}

export function climb(overrides: Partial<ClimbFact> = {}): ClimbFact {
  return {
    boardType: 'kilter',
    climbUuid: 'climb-a',
    setterId: 'setter',
    isDraft: false,
    isListed: true,
    isHidden: false,
    ...overrides,
  };
}

/** `count` listed climbs `climb-0`… by `setterId`. */
export function climbs(count: number, setterId: string | null = 'setter'): ClimbFact[] {
  return Array.from({ length: count }, (_, index) => climb({ climbUuid: `climb-${index}`, setterId }));
}

let tickSequence = 0;

export function tick(overrides: Partial<TickFact> = {}): TickFact {
  tickSequence++;
  const createdAt = overrides.createdAt ?? NOON;
  const climbUuid = overrides.climbUuid ?? 'climb-a';
  return {
    tickId: tickSequence,
    tickUuid: `tick-${String(tickSequence).padStart(5, '0')}`,
    userId: 'climber',
    boardType: 'kilter',
    climbUuid,
    canonicalClimbUuid: overrides.canonicalClimbUuid ?? climbUuid,
    layoutId: 1,
    boardId: 10,
    gymId: 20,
    angle: 40,
    status: 'send',
    origin: 'native',
    quality: null,
    difficulty: null,
    opinionManaged: false,
    createdAt,
    climbedAt: createdAt,
    audience: 'public',
    ...overrides,
  };
}

export function grade(overrides: Partial<ClimbGrade> = {}): ClimbGrade {
  return { boardType: 'kilter', climbUuid: 'climb-a', angle: 40, gradeBonus: 2, gradeSource: 'crowd', ...overrides };
}

export function beta(overrides: Partial<BetaFact> = {}): BetaFact {
  const climbUuid = overrides.climbUuid ?? 'climb-a';
  return {
    boardType: 'kilter',
    climbUuid,
    canonicalClimbUuid: overrides.canonicalClimbUuid ?? climbUuid,
    link: 'https://www.instagram.com/p/AAA/',
    angle: 40,
    isListed: true,
    createdAt: '2026-06-10T12:00:00.000Z',
    createdByUserId: 'poster',
    videoIdentity: 'instagram:AAA',
    verified: true,
    audience: 'public',
    attachedTick: null,
    ...overrides,
  };
}

export function referral(overrides: Partial<ReferralFact> = {}): ReferralFact {
  return {
    referredUserId: 'invitee',
    referrerId: 'inviter',
    signedUpAt: NOON,
    excluded: false,
    activated: true,
    retained: false,
    ...overrides,
  };
}

/** Rows for one earner and kind. */
export function rowsOf(rows: readonly DesiredRow[], userId: string, kind?: DesiredRow['kind']): DesiredRow[] {
  return rows.filter((row) => row.userId === userId && (kind === undefined || row.kind === kind));
}

export function pointsOf(rows: readonly DesiredRow[]): number {
  return rows.reduce((total, row) => total + row.points, 0);
}

/** Deterministic shuffle (reverse, then interleave halves), for "input order never matters" checks. */
export function shuffled<Value>(values: readonly Value[]): Value[] {
  const reversed = [...values].reverse();
  const half = Math.ceil(reversed.length / 2);
  return reversed
    .flatMap((_, index) => (index % 2 === 0 ? reversed[index / 2] : reversed[half + (index - 1) / 2]))
    .filter((value) => value !== undefined);
}
