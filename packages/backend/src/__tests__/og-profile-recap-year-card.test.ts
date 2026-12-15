/**
 * The year recap card's structure, not its pixels: what the text column says,
 * which months the bars fill, and that the three numbers never cut a grade.
 */
import { describe, expect, it } from 'vite-plus/test';
import { buildProfileSummary, type ProfileTickFact } from '@boardsesh/profile-stats';
import {
  buildProfileYearRecapCardContent,
  isRecapYearOpen,
  recapYearFactsWindow,
  recapYearLabel,
  yearRecapCardDataOf,
  yearRecapHeroLines,
  yearRecapTopBoardLine,
  type ProfileYearRecapCardData,
  type YearRecapCardMonth,
} from '../services/og-family/profile-year-recap-model';
import { recapPanelTiles } from '../services/og-family/profile-recap-panel';
import { profileYearRecapPanelSvg, yearRecapBars } from '../services/og-family/profile-year-recap-panel';

const FONT = 'Noto Sans';
/** Monday 14 December 2026, 20:00 in Los Angeles. */
const NOW = Date.parse('2026-12-15T04:00:00Z');
/** Sunday 15 March 2026, 13:00 in Los Angeles. */
const MARCH = Date.parse('2026-03-15T20:00:00Z');
const LOS_ANGELES = 'America/Los_Angeles';

let sequence = 0;
function fact(overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'climbedAt'>): ProfileTickFact {
  sequence += 1;
  return {
    uuid: `year-card-${String(sequence).padStart(4, '0')}`,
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

function cardData(
  facts: ProfileTickFact[],
  year: number,
  options: { timeZone?: string; now?: number; boardType?: string | null } = {},
): ProfileYearRecapCardData | null {
  const now = options.now ?? NOW;
  const summary = buildProfileSummary({
    facts,
    scope: { period: 'year', year, boardType: options.boardType ?? null },
    timeZone: options.timeZone ?? LOS_ANGELES,
    now,
    perspective: 'other',
  });
  return yearRecapCardDataOf(summary, now);
}

/** Sixteen 2025 sends: three in February, six in May (two flashes, hardest 7c+/V10), seven in October. */
function finishedYear(): ProfileTickFact[] {
  const at = (date: string, hour: number, overrides: Partial<ProfileTickFact> = {}) =>
    fact({ climbedAt: `${date} ${String(hour).padStart(2, '0')}:00:00`, ...overrides });
  return [
    ...[20, 21, 22].map((hour) => at('2025-02-10', hour)),
    at('2025-05-05', 20, { status: 'flash' }),
    at('2025-05-05', 21, { difficulty: 27 }),
    at('2025-05-05', 22),
    at('2025-05-12', 20, { status: 'flash' }),
    at('2025-05-12', 21),
    at('2025-05-12', 22),
    ...[20, 21, 22, 23].map((hour) => at('2025-10-07', hour)),
    ...[20, 21, 22].map((hour) => at('2025-10-14', hour)),
    // An attempt: a climbing day, never a send.
    at('2025-11-03', 20, { status: 'attempt' }),
    // The years either side, in Los Angeles.
    fact({ climbedAt: '2025-01-01 06:00:00' }),
    fact({ climbedAt: '2026-01-01 09:00:00' }),
  ];
}

describe('year card data', () => {
  it('reads the year from the summary: sends, days, sessions, flashes, hardest and months', () => {
    const data = cardData(finishedYear(), 2025);

    expect(data).toMatchObject({
      year: 2025,
      soFar: false,
      sends: 16,
      climbingDays: 6,
      flashes: 2,
      hardest: { difficulty: 27, boardType: 'kilter' },
    });
    expect(data?.months.map((entry) => entry.sends)).toEqual([0, 3, 0, 0, 6, 0, 0, 0, 0, 7, 0, 0]);
    expect(data?.months.every((entry) => !entry.upcoming)).toBe(true);
    expect(data?.months[0].month).toBe('2025-01');
    expect(data?.months[11].month).toBe('2025-12');
  });

  it('keeps a send at 23:30 local on New Year’s Eve in the year it was climbed', () => {
    // 31 December 2025 23:30 in Los Angeles is 1 January 2026 07:30 UTC.
    const facts = [
      ...finishedYear().filter((entry) => entry.climbedAt.startsWith('2025-')),
      fact({ climbedAt: '2026-01-01 07:30:00' }),
    ];

    expect(cardData(facts, 2025)?.months[11].sends).toBe(1);
    expect(cardData(facts, 2026)).toBeNull();
  });

  it('is null under ten sends, so the route answers its 404', () => {
    const nine = finishedYear().slice(0, 9);
    expect(cardData(nine, 2025)).toBeNull();
    // A year with no sends falls back to all time; that is no card either.
    expect(cardData(finishedYear(), 2023)).toBeNull();
  });

  it('counts one board only when the link names it', () => {
    const facts = [
      ...finishedYear(),
      ...[1, 2, 3].map((day) =>
        fact({ climbedAt: `2025-08-0${day} 20:00:00`, boardType: 'tension', layoutId: 9, difficulty: 22 }),
      ),
    ];

    expect(cardData(facts, 2025)?.sends).toBe(19);
    expect(cardData(facts, 2025, { boardType: 'kilter' })?.sends).toBe(16);
    expect(cardData(facts, 2025, { boardType: 'tension' })).toBeNull();
  });

  it('names the most climbed board and its share for a year on every board, never for one board', () => {
    const facts = [
      ...finishedYear(),
      ...[1, 2, 3, 4].map((day) =>
        fact({ climbedAt: `2025-08-0${day} 20:00:00`, boardType: 'tension', layoutId: 10, difficulty: 22 }),
      ),
    ];
    // 16 of 20 sends on the Kilter Original.
    expect(cardData(facts, 2025)?.topBoard).toEqual({ name: 'Kilter Original', percent: 80, spray: false });
    expect(cardData(finishedYear(), 2025)?.topBoard).toEqual({ name: 'Kilter Original', percent: 100, spray: false });
    expect(cardData(facts, 2025, { boardType: 'kilter' })?.topBoard).toBeNull();
  });

  it('calls a Spraywall "a Spraywall", never by its own name', () => {
    const wall = finishedYear().map((entry) => ({ ...entry, boardType: 'spray', layoutId: 9_000_001 }));
    const data = cardData(wall, 2025);
    expect(data?.topBoard).toEqual({ name: 'Spraywall', percent: 100, spray: true });
    expect(yearRecapTopBoardLine(data?.topBoard ?? null)).toEqual({ lead: 'All on a ', name: 'Spraywall' });
  });

  it('marks the months after this one as still to come in a running year', () => {
    const facts = Array.from({ length: 12 }, (_, index) =>
      fact({ climbedAt: `2026-0${1 + (index % 3)}-0${1 + (index % 7)} 20:00:00` }),
    );
    const data = cardData(facts, 2026, { now: MARCH });

    expect(data?.soFar).toBe(true);
    expect(data?.months.map((entry) => entry.upcoming)).toEqual([
      false,
      false,
      false,
      ...Array.from({ length: 9 }, () => true),
    ]);
  });

  it('reads the year as running in the climber’s zone, not the server’s', () => {
    // 1 December 03:00 UTC is still 30 November in Los Angeles, already December in Sydney.
    const firstOfDecemberUtc = Date.parse('2026-12-01T03:00:00Z');
    const facts = Array.from({ length: 10 }, (_, index) =>
      fact({ climbedAt: `2026-06-${String(index + 2).padStart(2, '0')} 12:00:00` }),
    );

    expect(cardData(facts, 2026, { now: firstOfDecemberUtc })?.soFar).toBe(true);
    expect(cardData(facts, 2026, { now: firstOfDecemberUtc, timeZone: 'Australia/Sydney' })?.soFar).toBe(false);
  });
});

describe('year card text', () => {
  it('leads with volume and consistency for a finished year', () => {
    const data = cardData(finishedYear(), 2025)!;
    const content = buildProfileYearRecapCardContent({
      displayName: 'Sam Rivera',
      avatar: null,
      data,
      fontFamily: FONT,
    });

    expect(content.identity?.name).toBe('Sam Rivera');
    expect(content.eyebrow?.runs.map((run) => run.text).join('')).toBe('2025');
    expect(content.hero.runs.map((run) => run.text).join('')).toBe('16 sends');
    expect(content.rows.map((row) => row.runs.map((run) => run.text).join(''))).toEqual([
      'over 6 days',
      'All on Kilter Original',
    ]);
    expect(content.hero.wrap).toBe(false);
  });

  it('puts the top board under the days as a share, wrapping a long name rather than cutting it', () => {
    const data = {
      ...cardData(finishedYear(), 2025)!,
      topBoard: { name: 'Quantum Board S Fitness', percent: 75, spray: false },
    };
    const content = buildProfileYearRecapCardContent({
      displayName: 'Sam Rivera',
      avatar: null,
      data,
      fontFamily: FONT,
    });
    const [, boardRow] = content.rows;
    expect(boardRow.runs.map((run) => run.text)).toEqual(['75% on ', 'Quantum Board S Fitness']);
    expect(boardRow.maxLines).toBe(2);
    expect(yearRecapTopBoardLine(null)).toBeNull();

    const unnamed = buildProfileYearRecapCardContent({
      displayName: 'Sam Rivera',
      avatar: null,
      data: { ...data, topBoard: null },
      fontFamily: FONT,
    });
    expect(unnamed.rows).toHaveLength(1);
  });

  it('says "so far" for the running year before December, and plain from 1 December', () => {
    expect(recapYearLabel({ year: 2026, soFar: true })).toBe('2026 so far');
    expect(recapYearLabel({ year: 2026, soFar: false })).toBe('2026');
  });

  it('counts in singular and plural', () => {
    expect(yearRecapHeroLines({ sends: 10, climbingDays: 1 })).toEqual(['10 sends', 'on 1 day']);
    expect(yearRecapHeroLines({ sends: 1204, climbingDays: 96 })).toEqual(['1,204 sends', 'over 96 days']);
  });

  it('names no climb anywhere in the column or the panel', async () => {
    const data = cardData(finishedYear(), 2025)!;
    const content = buildProfileYearRecapCardContent({
      displayName: 'Sam Rivera',
      avatar: null,
      data,
      fontFamily: FONT,
    });
    const svg = await profileYearRecapPanelSvg(data, FONT);
    const drawn = [content.hero, ...content.rows].flatMap((line) => line.runs.map((run) => run.text));

    for (const text of [...drawn, svg]) {
      expect(text).not.toMatch(/Climb \d/);
    }
  });
});

/** Twelve months, January first; months from `upcomingFrom` on are still to come. */
function monthsOf(sends: readonly number[], upcomingFrom = 12): YearRecapCardMonth[] {
  return Array.from({ length: 12 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, '0')}`,
    sends: index >= upcomingFrom ? 0 : (sends[index] ?? 0),
    upcoming: index >= upcomingFrom,
  }));
}

describe('year bars', () => {
  it('scales each month to the busiest, the earliest of a tie in the tint', () => {
    const bars = yearRecapBars(monthsOf([4, 8, 0, 8, 2, 0, 0, 0, 0, 0, 0, 1]));

    expect(bars).toHaveLength(12);
    expect(bars.map((bar) => bar.busiest)).toEqual([false, true, ...Array.from({ length: 10 }, () => false)]);
    expect(bars[1].height).toBe(bars[3].height);
    expect(bars[0].height).toBe(Math.round(bars[1].height / 2));
    // A month off is a short stub on the baseline, never a gap.
    expect(bars[2].height).toBeGreaterThan(0);
    expect(bars[2].height).toBeLessThan(bars[11].height);
    expect(bars[2].top + bars[2].height).toBe(bars[1].top + bars[1].height);
    // Left to right, evenly spaced.
    const gaps = bars.slice(1).map((bar, index) => bar.centre - bars[index].centre);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('draws a month still to come as a dashed outline with no number', async () => {
    const data: ProfileYearRecapCardData = {
      year: 2026,
      soFar: true,
      sends: 12,
      climbingDays: 4,
      sessions: 4,
      flashes: 1,
      hardest: { difficulty: 20, boardType: 'kilter' },
      months: monthsOf([5, 0, 7], 3),
      topBoard: null,
    };
    const svg = await profileYearRecapPanelSvg(data, FONT);

    expect(svg.match(/stroke-dasharray="6 5"/g)).toHaveLength(9);
    // Counts print above the two months with sends only.
    expect(svg).toContain('>5</text>');
    expect(svg).toContain('>7</text>');
    expect(svg).not.toContain('>0</text>');
  });

  it('shows Sessions, Flashes and Hardest whole, shrinking a long grade instead of cutting', async () => {
    const data = { ...cardData(finishedYear(), 2025)!, hardest: { difficulty: 33, boardType: 'kilter' } };
    const tiles = recapPanelTiles(data);
    const svg = await profileYearRecapPanelSvg(data, FONT);

    expect(tiles.map((tile) => tile.label)).toEqual(['SESSIONS', 'FLASHES', 'HARDEST']);
    expect(svg).toContain('>8c+/V16</text>');
    expect(svg).not.toContain('…');
  });
});

describe('year request bounds', () => {
  it('opens years from 2000 to the current year in the zone', () => {
    // 1 January 03:00 UTC is still New Year's Eve in Los Angeles, already New Year's Day in Sydney.
    const newYearUtc = Date.parse('2027-01-01T03:00:00Z');
    expect(isRecapYearOpen(2026, LOS_ANGELES, newYearUtc)).toBe(true);
    expect(isRecapYearOpen(2027, LOS_ANGELES, newYearUtc)).toBe(false);
    expect(isRecapYearOpen(2027, 'Australia/Sydney', newYearUtc)).toBe(true);
    expect(isRecapYearOpen(2000, LOS_ANGELES, NOW)).toBe(true);
    expect(isRecapYearOpen(1999, LOS_ANGELES, NOW)).toBe(false);
    expect(isRecapYearOpen(2025.5, LOS_ANGELES, NOW)).toBe(false);
  });

  it('reads two days either side of the year, enough for any zone', () => {
    expect(recapYearFactsWindow(2026)).toEqual({ from: '2025-12-30 00:00:00', to: '2027-01-03 00:00:00' });
  });
});
