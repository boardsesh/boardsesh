/**
 * The adversarial profile of plan 5.3 ("Farming budget"), played through the
 * real planners on made-up facts so the dry run can say where it lands on the
 * ladder. Decision 2's target: below Rung 4 after three months.
 *
 * One account older than 14 days farms alone at every daily cap, for 90 days
 * from the first of a month:
 * - it logs 10 rated sends a day on other setters' climbs, each at a fresh
 *   climb-angle (so every rating is scarce), cycling 3, 4 and 5 stars to beat
 *   the same-value streak;
 * - 2 of those sends a day carry a verified Instagram video, the climb's first;
 * - each sock (also older than 14 days) first sends one climb by each of three
 *   decoy setters (sender diversity), then sends one of the account's climbs a
 *   day with 5 stars, early enough to rank in every climb's first 10.
 *
 * Pure: no I/O, the same answer every run for the shipped prices and guards.
 */
import {
  planFirstBetaRows,
  planRatingRows,
  planSettingRows,
  rungFor,
  DAY_MS,
  type AccountFact,
  type BetaFact,
  type ClimbFact,
  type DesiredRow,
  type TickFact,
} from '@boardsesh/contribution-points';

export const ADVERSARIAL_TARGET_RUNG_BELOW = 4;

export type AdversarialProfileOptions = { days?: number; socks?: number; start?: Date };

export type AdversarialProfileReport = {
  days: number;
  socks: number;
  pointsByKind: Record<string, number>;
  lifetime: number;
  rung: number | null;
  meetsTarget: boolean;
};

const BOARD = 'kilter';
const ATTACKER = 'adversary';
const RATINGS_PER_DAY = 10;
const FIRST_BETAS_PER_DAY = 2;
const HOUR_MS = 3_600_000;

type FactBuilder = { accounts: AccountFact[]; climbs: ClimbFact[]; ticks: TickFact[]; betas: BetaFact[] };

function addClimb(facts: FactBuilder, climbUuid: string, setterId: string): void {
  facts.climbs.push({ boardType: BOARD, climbUuid, setterId, isDraft: false, isListed: true, isHidden: false });
}

function addSend(facts: FactBuilder, userId: string, climbUuid: string, at: Date, quality: number | null): string {
  const tickUuid = `${userId}-${facts.ticks.length}`;
  facts.ticks.push({
    tickUuid,
    userId,
    boardType: BOARD,
    climbUuid,
    layoutId: 1,
    boardId: null,
    gymId: null,
    angle: 40,
    status: 'send',
    origin: 'native',
    quality,
    createdAt: at,
    climbedAt: at,
    precision: 'instant',
    audience: 'public',
  });
  return tickUuid;
}

function addFirstBeta(facts: FactBuilder, climbUuid: string, tickUuid: string, at: Date): void {
  facts.betas.push({
    boardType: BOARD,
    climbUuid,
    link: `https://www.instagram.com/reel/${climbUuid}/`,
    origin: 'user',
    createdAt: at.toISOString(),
    createdByUserId: ATTACKER,
    tickUuid,
    videoIdentity: `instagram:${climbUuid}`,
    thumbnail: 'https://example.com/thumbnail.jpg',
    foreignUsername: null,
    audience: 'public',
    tickAudience: null,
  });
}

function buildFacts(days: number, socks: number, start: Date): FactBuilder {
  const startMs = start.getTime();
  const sockIds = Array.from({ length: socks }, (_, index) => `sock-${index}`);
  const decoySetters = ['decoy-0', 'decoy-1', 'decoy-2'];
  const otherSetter = 'other-setter';
  const facts: FactBuilder = { accounts: [], climbs: [], ticks: [], betas: [] };
  for (const userId of [ATTACKER, ...sockIds, ...decoySetters, otherSetter]) {
    facts.accounts.push({ userId, createdAt: new Date(startMs - 30 * DAY_MS) });
  }
  decoySetters.forEach((setterId) => addClimb(facts, `${setterId}-climb`, setterId));
  for (let day = 0; day < days; day++) {
    const dayStart = startMs + day * DAY_MS;
    addClimb(facts, `adversary-climb-${day}`, ATTACKER);
    for (let rating = 0; rating < RATINGS_PER_DAY; rating++) {
      const climbUuid = `rated-${day}-${rating}`;
      const at = new Date(dayStart + (rating + 1) * HOUR_MS);
      addClimb(facts, climbUuid, otherSetter);
      const tickUuid = addSend(facts, ATTACKER, climbUuid, at, 3 + ((day * RATINGS_PER_DAY + rating) % 3));
      if (rating < FIRST_BETAS_PER_DAY) {
        addFirstBeta(facts, climbUuid, tickUuid, new Date(at.getTime() + 60_000));
      }
    }
    sockIds.forEach((sockId, sockIndex) => {
      const at = new Date(dayStart + (12 + sockIndex) * HOUR_MS);
      if (day === 0) {
        decoySetters.forEach((setterId, decoyIndex) =>
          addSend(facts, sockId, `${setterId}-climb`, new Date(at.getTime() - (decoyIndex + 1) * HOUR_MS), null),
        );
      }
      addSend(facts, sockId, `adversary-climb-${day}`, at, 5);
    });
  }
  return facts;
}

export function simulateAdversarialProfile(options: AdversarialProfileOptions = {}): AdversarialProfileReport {
  const days = options.days ?? 90;
  const socks = options.socks ?? 3;
  const facts = buildFacts(days, socks, options.start ?? new Date('2026-01-01T00:00:00Z'));
  const rows: DesiredRow[] = [
    ...planSettingRows(facts),
    ...planRatingRows(facts),
    ...planFirstBetaRows({ ...facts, betas: facts.betas }),
  ].filter((row) => row.userId === ATTACKER);
  const pointsByKind: Record<string, number> = {};
  for (const row of rows) {
    pointsByKind[row.kind] = (pointsByKind[row.kind] ?? 0) + row.points;
  }
  const lifetime = rows.reduce((sum, row) => sum + row.points, 0);
  const { rung } = rungFor(lifetime);
  return { days, socks, pointsByKind, lifetime, rung, meetsTarget: (rung ?? 0) < ADVERSARIAL_TARGET_RUNG_BELOW };
}
