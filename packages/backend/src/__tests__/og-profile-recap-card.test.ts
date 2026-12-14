/**
 * The recap card's structure, not its pixels: what the text column says, which
 * days the calendar fills, and that the three numbers never cut a grade.
 */
import { describe, expect, it } from 'vite-plus/test';
import { buildProfileSummary, type ProfileTickFact } from '@boardsesh/profile-stats';
import {
  buildProfileRecapCardContent,
  canonicalTimeZone,
  isRecapMonthOpen,
  recapCalendarCells,
  recapCardDataOf,
  recapFactsWindow,
  recapHeroLines,
  type ProfileRecapCardData,
} from '../services/og-family/profile-recap-model';
import { fitRecapValuePx, profileRecapPanelSvg, recapPanelTiles } from '../services/og-family/profile-recap-panel';

const FONT = 'Noto Sans';
/** Monday 14 December 2026, 20:00 in Los Angeles. */
const NOW = Date.parse('2026-12-15T04:00:00Z');
const LOS_ANGELES = 'America/Los_Angeles';

let sequence = 0;
function fact(overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'climbedAt'>): ProfileTickFact {
  sequence += 1;
  return {
    uuid: `recap-card-${String(sequence).padStart(4, '0')}`,
    boardType: 'kilter',
    layoutId: 1,
    climbUuid: `climb-${sequence}`,
    climbName: `Climb ${sequence}`,
    angle: 40,
    isMirror: false,
    difficulty: 18,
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

function cardData(facts: ProfileTickFact[], month: string, timeZone = LOS_ANGELES): ProfileRecapCardData | null {
  const summary = buildProfileSummary({
    facts,
    scope: { period: 'month', month },
    timeZone,
    now: NOW,
    perspective: 'other',
  });
  return recapCardDataOf(summary, facts, NOW);
}

function columnText(data: ProfileRecapCardData, displayName: string | null = 'Sam Rivera') {
  const content = buildProfileRecapCardContent({ displayName, avatar: null, data, fontFamily: FONT });
  return {
    content,
    name: content.identity?.name,
    month: content.eyebrow?.runs.map((run) => run.text).join(''),
    hero: content.hero.runs.map((run) => run.text).join(''),
    rows: content.rows.map((row) => row.runs.map((run) => run.text).join('')),
  };
}

/** Twelve sends over four November days, one an attempt-only day, two flashes, hardest 7c+/V10. */
function establishedMonth(): ProfileTickFact[] {
  const at = (day: number, hour: number, overrides: Partial<ProfileTickFact> = {}) =>
    fact({ climbedAt: `2026-11-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:00:00`, ...overrides });
  return [
    at(3, 20, { status: 'flash' }),
    at(3, 21),
    at(3, 22),
    at(10, 20, { status: 'flash' }),
    at(10, 21),
    at(10, 22, { difficulty: 27 }),
    at(17, 20),
    at(17, 21),
    at(17, 22),
    at(24, 20),
    at(24, 21),
    at(24, 22),
    // An attempt: a climbing day, never a send.
    at(26, 20, { status: 'attempt' }),
    // October and December: outside the month in Los Angeles.
    fact({ climbedAt: '2026-11-01 06:00:00' }),
    fact({ climbedAt: '2026-12-01 09:00:00' }),
  ];
}

describe('recap card data', () => {
  it('reads the month from the summary: sends, days, sessions, flashes and hardest', () => {
    const data = cardData(establishedMonth(), '2026-11');

    expect(data).toMatchObject({
      month: '2026-11',
      kind: 'full',
      sends: 12,
      climbingDays: 5,
      flashes: 2,
      hardest: { difficulty: 27, boardType: 'kilter' },
      today: null,
    });
    // UTC evening on the 3rd is midday the same day in Los Angeles.
    expect(data?.climbedDates).toEqual(['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24', '2026-11-26']);
  });

  it('keeps a send at 23:30 local on the last day in that month', () => {
    // 31 January 23:30 in Los Angeles is 1 February 07:30 UTC.
    const facts = [fact({ climbedAt: '2026-02-01 07:30:00' })];

    expect(cardData(facts, '2026-01')?.climbedDates).toEqual(['2026-01-31']);
    expect(cardData(facts, '2026-02')).toBeNull();
  });

  it('is null for a month with no send, so the route answers its 404', () => {
    const attemptsOnly = [fact({ climbedAt: '2026-11-10 20:00:00', status: 'attempt' })];

    expect(cardData(attemptsOnly, '2026-11')).toBeNull();
    // The summary falls back to all time when the month is empty; that is no card either.
    expect(cardData(establishedMonth(), '2026-09')).toBeNull();
  });

  it('marks the rest of the current month as still to come', () => {
    const data = cardData([fact({ climbedAt: '2026-12-02 20:00:00' })], '2026-12');

    expect(data?.today).toBe('2026-12-14');
    const states = recapCalendarCells(data!).cells.map((cell) => cell.state);
    expect(states.slice(0, 14).filter((state) => state === 'ahead')).toEqual([]);
    expect(states.slice(14).every((state) => state === 'ahead')).toBe(true);
  });
});

describe('recap card text', () => {
  it('leads with volume and consistency for an established month', () => {
    const text = columnText(cardData(establishedMonth(), '2026-11')!);

    expect(text.name).toBe('Sam Rivera');
    expect(text.month).toBe('November 2026');
    expect(text.hero).toBe('12 sends');
    expect(text.rows).toEqual(['over 5 days']);
    // One line that shrinks rather than wraps.
    expect(text.content.hero.wrap).toBe(false);
  });

  it('says "so far" for the running month under the recap threshold', () => {
    const data = cardData(
      [fact({ climbedAt: '2026-12-07 20:00:00' }), fact({ climbedAt: '2026-12-07 21:00:00' })],
      '2026-12',
    )!;
    const text = columnText(data);

    expect(data.kind).toBe('soFar');
    expect(data.today).toBe('2026-12-14');
    expect(text.hero).toBe('2 sends');
    expect(text.rows).toEqual(['on 1 day so far']);
  });

  it('never says "so far" for a finished month, however few its sends', () => {
    const data = cardData(
      [fact({ climbedAt: '2026-11-07 20:00:00' }), fact({ climbedAt: '2026-11-07 21:00:00' })],
      '2026-11',
    )!;
    const text = columnText(data);

    expect(data.kind).toBe('soFar');
    expect(data.today).toBeNull();
    expect(text.rows).toEqual(['on 1 day']);
  });

  it('reads the month as running in the climber’s zone, not the server’s', () => {
    // 1 December 03:00 UTC is still 30 November in Los Angeles, already December in Sydney.
    const firstOfDecemberUtc = Date.parse('2026-12-01T03:00:00Z');
    const facts = [fact({ climbedAt: '2026-11-20 20:00:00' })];
    const novemberIn = (timeZone: string) => {
      const summary = buildProfileSummary({
        facts,
        scope: { period: 'month', month: '2026-11' },
        timeZone,
        now: firstOfDecemberUtc,
        perspective: 'other',
      });
      return recapHeroLines(recapCardDataOf(summary, facts, firstOfDecemberUtc)!)[1];
    };

    expect(novemberIn(LOS_ANGELES)).toBe('on 1 day so far');
    expect(novemberIn('Australia/Sydney')).toBe('on 1 day');
  });

  it('counts in singular and plural', () => {
    const running = { kind: 'soFar', today: '2026-12-14' } as const;
    expect(recapHeroLines({ ...running, sends: 1, climbingDays: 1 })).toEqual(['1 send', 'on 1 day so far']);
    expect(recapHeroLines({ kind: 'full', today: null, sends: 1204, climbingDays: 31 })).toEqual([
      '1,204 sends',
      'over 31 days',
    ]);
  });

  it('names no climb anywhere in the column or the panel', async () => {
    const data = cardData(establishedMonth(), '2026-11')!;
    const text = columnText(data);
    const svg = await profileRecapPanelSvg(data, FONT);

    for (const drawn of [text.hero, ...text.rows, text.month ?? '', svg]) {
      expect(drawn).not.toMatch(/Climb \d/);
    }
  });

  it('falls back to the family name and no monogram for a climber with no name', () => {
    const text = columnText(cardData(establishedMonth(), '2026-11')!, '  ');
    expect(text.name).toBe('Climber');
    expect(text.content.identity?.avatar).toBeNull();
  });
});

describe('recap calendar', () => {
  it('lays a month out Monday first, one cell per day', () => {
    // 1 December 2026 is a Tuesday; 1 February 2027 a Monday.
    const december = recapCalendarCells({ month: '2026-12', climbedDates: ['2026-12-02'], today: null });
    expect(december.cells).toHaveLength(31);
    expect(december.cells[0]).toEqual({ day: 1, column: 1, row: 0, state: 'rest' });
    expect(december.cells[1]).toMatchObject({ day: 2, column: 2, state: 'climbed' });
    expect(december.rows).toBe(5);

    const february = recapCalendarCells({ month: '2027-02', climbedDates: [], today: null });
    expect(february.cells[0]).toMatchObject({ column: 0, row: 0 });
    expect(february.rows).toBe(4);
  });

  it('draws a climbed day as a filled disc and a rest day as a ring, so shape tells them apart', async () => {
    const data = cardData(establishedMonth(), '2026-11')!;
    const svg = await profileRecapPanelSvg(data, FONT);

    const filled = svg.match(/<circle [^>]*fill="#7855FF"/g) ?? [];
    const rings = svg.match(/<circle [^>]*fill="none"[^>]*stroke=/g) ?? [];
    expect(filled).toHaveLength(data.climbedDates.length);
    expect(rings).toHaveLength(30 - data.climbedDates.length);
  });
});

describe('recap numbers', () => {
  it('shows Sessions, Flashes and Hardest at equal weight, the grade colour as a dot only', async () => {
    const data = cardData(establishedMonth(), '2026-11')!;
    const tiles = recapPanelTiles(data);

    expect(tiles.map((tile) => tile.label)).toEqual(['SESSIONS', 'FLASHES', 'HARDEST']);
    expect(tiles.map((tile) => tile.value)).toEqual([String(data.sessions), '2', '7c+/V10']);
    expect(tiles[2].accent).toMatch(/^#[0-9A-Fa-f]{6}$/);

    const svg = await profileRecapPanelSvg(data, FONT);
    const values = [...svg.matchAll(/font-size="(\d+)" font-weight="800" fill="([^"]+)"[^>]*>([^<]+)</g)];
    expect(values.map((match) => match[3])).toEqual(tiles.map((tile) => tile.value));
    expect(new Set(values.map((match) => match[2]))).toEqual(new Set(['#F8FAFC']));
  });

  it.each([
    ['7c+/V10', 27],
    ['8b+/V14', 31],
    ['8c+/V16', 33],
  ])('prints %s whole, shrinking the size instead of cutting', async (label, difficulty) => {
    const data: ProfileRecapCardData = {
      month: '2026-11',
      kind: 'full',
      sends: 10,
      climbingDays: 3,
      sessions: 3,
      flashes: 10_000,
      hardest: { difficulty, boardType: 'kilter' },
      climbedDates: [],
      today: null,
    };
    const svg = await profileRecapPanelSvg(data, FONT);
    expect(svg).toContain(`>${label}</text>`);
    expect(svg).not.toContain('…');
  });

  it('fits a value by shrinking, never below the floor', async () => {
    expect(await fitRecapValuePx('6', 136, FONT)).toBe(44);
    const shrunk = await fitRecapValuePx('8c+/V16', 60, FONT);
    expect(shrunk).toBeLessThan(44);
    expect(shrunk).toBeGreaterThanOrEqual(20);
    expect(await fitRecapValuePx('8c+/V16', 1, FONT)).toBe(20);
  });

  it('shows a dash for a month whose sends are all ungraded', () => {
    expect(recapPanelTiles({ sessions: 1, flashes: 1, hardest: null })[2]).toEqual({
      value: '–',
      label: 'HARDEST',
      accent: null,
    });
  });
});

describe('recap request bounds', () => {
  it('spells each zone one way and reads an unknown one as UTC, as profileSummary does', () => {
    expect(canonicalTimeZone('america/los_angeles')).toBe(LOS_ANGELES);
    expect(canonicalTimeZone('Mars/Olympus_Mons')).toBe('UTC');
    expect(canonicalTimeZone(null)).toBe('UTC');
  });

  it('opens months from 2000-01 to the current month in the zone', () => {
    // 1 January 03:00 UTC is still New Year's Eve in Los Angeles, already New Year's Day in Sydney.
    const newYearUtc = Date.parse('2027-01-01T03:00:00Z');
    expect(isRecapMonthOpen('2026-12', LOS_ANGELES, newYearUtc)).toBe(true);
    expect(isRecapMonthOpen('2027-01', LOS_ANGELES, newYearUtc)).toBe(false);
    expect(isRecapMonthOpen('2027-01', 'Australia/Sydney', newYearUtc)).toBe(true);
    expect(isRecapMonthOpen('2000-01', LOS_ANGELES, NOW)).toBe(true);
    expect(isRecapMonthOpen('1999-12', LOS_ANGELES, NOW)).toBe(false);
  });

  it('reads two days either side of the month, enough for any zone', () => {
    expect(recapFactsWindow('2026-12')).toEqual({ from: '2026-11-29 00:00:00', to: '2027-01-03 00:00:00' });
  });
});
