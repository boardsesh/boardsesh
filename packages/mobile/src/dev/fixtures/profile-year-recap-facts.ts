import type { ProfileTickFact } from '@boardsesh/profile-stats';
import { sessionFacts, type SessionSpec } from './profile-summary-facts';

// Tick facts for the year recap stories: a year on two boards with 300-odd sends, the typical
// year (14 sends over 4 days), a year still in March, and the thin years under the recap's ten
// sends. Only dates and grade ids live here; the real builders make every number on screen.

/** Kilter difficulty ids, easiest first. */
const GRADES = [16, 18, 20, 22, 24, 26, 28, 30] as const;

/** Dates from `from` to `to` (inclusive), stepping by `steps` in turn, leaving out `skip`'s range. */
function steppedDates(from: string, to: string, steps: readonly number[], skip?: { from: string; to: string }) {
  const dates: string[] = [];
  let cursor = Date.parse(`${from}T12:00:00Z`);
  const end = Date.parse(`${to}T12:00:00Z`);
  for (let index = 0; cursor <= end; index++) {
    const date = new Date(cursor).toISOString().slice(0, 10);
    if (!skip || date < skip.from || date > skip.to) {
      dates.push(date);
    }
    cursor += steps[index % steps.length] * 24 * 60 * 60 * 1000;
  }
  return dates;
}

/** The same session on a Tension board: its own climbs, its own session, a lower grade range. */
function onTension(facts: ProfileTickFact[]): ProfileTickFact[] {
  return facts.map((fact) => ({
    ...fact,
    uuid: `${fact.uuid}-tension`,
    climbUuid: `${fact.climbUuid}-tension`,
    boardType: 'tension',
    layoutId: 10,
    angle: 35,
    sessionId: `${fact.sessionId}-tension`,
  }));
}

/**
 * 2026 on two boards: about 240 Kilter sends over most weeks (three summer weeks off) and about
 * 80 on a Tension board every week and a half. The hardest climbs are all Kilter.
 */
export function establishedYearFacts(): ProfileTickFact[] {
  const kilterDates = steppedDates('2026-01-03', '2026-12-12', [3, 4, 3, 5, 4, 3, 9], {
    from: '2026-08-02',
    to: '2026-08-23',
  });
  const kilter = kilterDates.flatMap((date, index) => {
    const sends: number[] = [GRADES[index % 5], GRADES[(index + 1) % 6], GRADES[(index + 3) % 7]];
    if (index % 9 === 4) {
      sends.push(GRADES[7]);
    }
    const spec: SessionSpec = { date, sends, flashes: index % 3 === 0 ? [0] : [], attempts: index % 2 };
    return sessionFacts(spec);
  });
  const tension = steppedDates('2026-02-08', '2026-11-29', [10, 11]).flatMap((date, index) =>
    onTension(sessionFacts({ date, sends: [GRADES[index % 3], GRADES[(index + 1) % 4], GRADES[1]] })),
  );
  return [...kilter, ...tension];
}

/** The median-ish year: 14 sends over 4 days, one board. */
export function typicalYearFacts(): ProfileTickFact[] {
  return [
    { date: '2026-02-14', sends: [GRADES[0], GRADES[1], GRADES[0], GRADES[1]], flashes: [0] },
    { date: '2026-05-09', sends: [GRADES[1], GRADES[2], GRADES[1]] },
    { date: '2026-09-20', sends: [GRADES[1], GRADES[2], GRADES[2], GRADES[3]], attempts: 2 },
    { date: '2026-11-29', sends: [GRADES[2], GRADES[1], GRADES[3]], flashes: [1] },
  ].flatMap(sessionFacts);
}

/** January to mid-March 2026, a session every four or five days: a year still running in March. */
export function runningMarchFacts(): ProfileTickFact[] {
  return steppedDates('2026-01-04', '2026-03-14', [4, 5]).flatMap((date, index) =>
    sessionFacts({
      date,
      sends: [GRADES[index % 4], GRADES[(index + 2) % 5], GRADES[(index + 1) % 6]],
      flashes: index % 4 === 0 ? [0] : [],
    }),
  );
}

/** Six sends over two days in 2026: under the recap's ten. */
export function thinYearFacts(): ProfileTickFact[] {
  return [
    { date: '2026-04-11', sends: [GRADES[0], GRADES[1], GRADES[1]] },
    { date: '2026-10-03', sends: [GRADES[1], GRADES[2], GRADES[0]] },
  ].flatMap(sessionFacts);
}
