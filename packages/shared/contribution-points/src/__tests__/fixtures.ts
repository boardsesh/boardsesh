/** Fact builders for the guard and planner tests. Each test flips one fact from these defaults. */
import type { AccountFact, BetaFact, ClimbFact, DesiredRow, TickFact } from '../types';
import type { ContributionFacts } from '../planners/facts';

/** Every account below is created here, so the 14-day gate is long past at `NOON`. */
export const ACCOUNTS_CREATED_AT = new Date('2026-01-01T00:00:00Z');
/** The reference instant most facts happen at. */
export const NOON = new Date('2026-06-10T12:00:00Z');

export function minutesAfter(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * 60_000);
}

export function daysAfter(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 86_400_000);
}

export function account(userId: string, createdAt: Date = ACCOUNTS_CREATED_AT): AccountFact {
  return { userId, createdAt };
}

export function accounts(...userIds: string[]): AccountFact[] {
  return userIds.map((userId) => account(userId));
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

let tickSequence = 0;

export function tick(overrides: Partial<TickFact> = {}): TickFact {
  tickSequence++;
  const createdAt = overrides.createdAt ?? NOON;
  return {
    tickUuid: `tick-${String(tickSequence).padStart(5, '0')}`,
    userId: 'sender',
    boardType: 'kilter',
    climbUuid: 'climb-a',
    layoutId: 1,
    boardId: 10,
    gymId: 20,
    angle: 40,
    status: 'send',
    origin: 'native',
    quality: null,
    createdAt,
    climbedAt: createdAt,
    precision: 'instant',
    audience: 'public',
    ...overrides,
  };
}

export function beta(overrides: Partial<BetaFact> = {}): BetaFact {
  return {
    boardType: 'kilter',
    climbUuid: 'climb-a',
    link: 'https://www.instagram.com/p/AAA/',
    origin: 'user',
    createdAt: '2026-06-10T12:00:00.000Z',
    createdByUserId: 'poster',
    tickUuid: null,
    videoIdentity: 'instagram:AAA',
    thumbnail: 'https://cdn.example/thumb.jpg',
    foreignUsername: null,
    audience: 'public',
    tickAudience: null,
    ...overrides,
  };
}

/**
 * Three climbs by three other setters, sent by `senderId` a week before
 * `NOON`, so the sender passes sender diversity from then on.
 */
export function diversityFacts(senderId: string): { climbs: ClimbFact[]; ticks: TickFact[]; accounts: AccountFact[] } {
  const setterIds = ['diverse-1', 'diverse-2', 'diverse-3'];
  const sentAt = daysAfter(NOON, -7);
  return {
    climbs: setterIds.map((setterId) => climb({ climbUuid: `climb-${setterId}`, setterId })),
    ticks: setterIds.map((setterId, index) =>
      tick({ userId: senderId, climbUuid: `climb-${setterId}`, createdAt: minutesAfter(sentAt, index * 30) }),
    ),
    accounts: setterIds.map((setterId) => account(setterId)),
  };
}

/** Facts for senders who pass diversity, plus the climbs, ticks and accounts given. */
export function settingFacts(input: {
  senderIds: string[];
  climbs: ClimbFact[];
  ticks: TickFact[];
  accounts?: AccountFact[];
}): ContributionFacts {
  const diversity = input.senderIds.map(diversityFacts);
  const diversityClimbs = diversity[0]?.climbs ?? [];
  return {
    climbs: [...input.climbs, ...diversityClimbs],
    ticks: [...input.ticks, ...diversity.flatMap((facts) => facts.ticks)],
    accounts: [...(input.accounts ?? accounts('setter', ...input.senderIds)), ...(diversity[0]?.accounts ?? [])],
  };
}

/** Rows for one earner and kind, the diversity setters' rows left out. */
export function rowsOf(rows: readonly DesiredRow[], userId: string, kind?: DesiredRow['kind']): DesiredRow[] {
  return rows.filter((row) => row.userId === userId && (kind === undefined || row.kind === kind));
}
