import type { ProfileTickFact } from '../../summary/facts';
import { createLocalCalendar } from '../../summary/month-bucket';
import { prepareTicks, type PreparedTick } from '../../summary/prepared-tick';

export const SYDNEY = 'Australia/Sydney';
export const LOS_ANGELES = 'America/Los_Angeles';

/** Monday 14 December 2026, 12:00 in Sydney (01:00 UTC). */
export const NOW = Date.parse('2026-12-14T01:00:00Z');

let sequence = 0;

/** One tick: a native Kilter send of `climb-a` at 40°, graded 20, unless overridden. */
export function fact(overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'climbedAt'>): ProfileTickFact {
  sequence += 1;
  return {
    uuid: `tick-${String(sequence).padStart(5, '0')}`,
    boardType: 'kilter',
    layoutId: 1,
    climbUuid: 'climb-a',
    climbName: 'Climb A',
    angle: 40,
    isMirror: false,
    difficulty: 20,
    status: 'send',
    attemptCount: 1,
    dayPrecision: false,
    reportingDate: null,
    sessionId: null,
    inferredSessionId: null,
    origin: 'native',
    ...overrides,
  };
}

export function prepare(facts: readonly ProfileTickFact[], timeZone: string = SYDNEY): PreparedTick[] {
  return prepareTicks(facts, createLocalCalendar(timeZone));
}

/** An ISO instant in UTC. */
export function utc(year: number, month: number, day: number, hour: number, minute: number = 0): string {
  return new Date(Date.UTC(year, month - 1, day, hour, minute)).toISOString();
}

/**
 * The typical climber: 11 ticks over two December sessions in Sydney, three
 * grades (16, 18, 20), six climbs sent, two of them flashed.
 *
 * - 3 Dec (`sess-dec-03`): A flash 16, B send 16, C attempt then send 18, D flash 18, E attempt 20.
 * - 10 Dec (`sess-dec-10`): E attempt then send 20, A repeat 16, F send 18, G attempt 20.
 */
export function typicalClimber(): ProfileTickFact[] {
  const first = (minute: number, overrides: Partial<ProfileTickFact>) =>
    fact({ sessionId: 'sess-dec-03', climbedAt: utc(2026, 12, 3, 7, minute), ...overrides });
  const second = (minute: number, overrides: Partial<ProfileTickFact>) =>
    fact({ sessionId: 'sess-dec-10', climbedAt: utc(2026, 12, 10, 7, minute), ...overrides });
  return [
    first(0, { climbUuid: 'climb-a', climbName: 'A', difficulty: 16, status: 'flash' }),
    first(10, { climbUuid: 'climb-b', climbName: 'B', difficulty: 16, status: 'send', attemptCount: 2 }),
    first(20, { climbUuid: 'climb-c', climbName: 'C', difficulty: 18, status: 'attempt' }),
    first(30, { climbUuid: 'climb-c', climbName: 'C', difficulty: 18, status: 'send' }),
    first(40, { climbUuid: 'climb-d', climbName: 'D', difficulty: 18, status: 'flash' }),
    first(50, { climbUuid: 'climb-e', climbName: 'E', difficulty: 20, status: 'attempt' }),
    second(0, { climbUuid: 'climb-e', climbName: 'E', difficulty: 20, status: 'attempt' }),
    second(10, { climbUuid: 'climb-e', climbName: 'E', difficulty: 20, status: 'send' }),
    second(20, { climbUuid: 'climb-a', climbName: 'A', difficulty: 16, status: 'send' }),
    second(30, { climbUuid: 'climb-f', climbName: 'F', difficulty: 18, status: 'send' }),
    second(40, { climbUuid: 'climb-g', climbName: 'G', difficulty: 20, status: 'attempt' }),
  ];
}

export const ESTABLISHED_GRADES = [12, 14, 16, 18, 20, 22, 24, 26];

/**
 * The established climber: 220 ticks in 22 sessions, two a month (the 5th and
 * 12th) from February to December 2026. Each session sends seven new climbs —
 * grades cycling through ESTABLISHED_GRADES, the first one flashed — and tries
 * three projects graded 28 without sending them. 154 climbs sent, 22 flashed.
 */
export function establishedClimber(): ProfileTickFact[] {
  const facts: ProfileTickFact[] = [];
  let session = 0;
  for (let month = 2; month <= 12; month += 1) {
    for (const day of [5, 12]) {
      const sessionId = `sess-${session}`;
      for (let send = 0; send < 7; send += 1) {
        facts.push(
          fact({
            sessionId,
            climbUuid: `climb-${session}-${send}`,
            climbName: `Climb ${session}-${send}`,
            difficulty: ESTABLISHED_GRADES[(session + send) % ESTABLISHED_GRADES.length],
            status: send === 0 ? 'flash' : 'send',
            angle: send % 2 === 0 ? 40 : 45,
            climbedAt: utc(2026, month, day, 8, send),
          }),
        );
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        facts.push(
          fact({
            sessionId,
            climbUuid: `project-${attempt}`,
            difficulty: 28,
            status: 'attempt',
            climbedAt: utc(2026, month, day, 9, attempt),
          }),
        );
      }
      session += 1;
    }
  }
  return facts;
}

/** `count` distinct climbs sent in one session on `day` of December 2026, one a minute. */
export function decemberSends(count: number, day: number = 8, sessionId: string = 'sess-dec'): ProfileTickFact[] {
  return Array.from({ length: count }, (_, index) =>
    fact({
      sessionId,
      climbUuid: `dec-${day}-${index}`,
      difficulty: 14 + (index % 4) * 2,
      status: index % 3 === 0 ? 'flash' : 'send',
      climbedAt: utc(2026, 12, day, 7, index),
    }),
  );
}
