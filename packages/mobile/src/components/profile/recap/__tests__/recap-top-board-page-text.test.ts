// The year's top-board page in words: the board named the way the app names it, "most" only when
// there are other boards, a Spraywall never named, the legend as one list with the ring, and the
// VoiceOver sentence reading each board once. Story facts through the real builders, in UTC.
import {
  buildProfileSummary,
  buildYearRecapPages,
  type ProfileTickFact,
  type YearRecapPage,
} from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import { PROFILE_STORY_NOW, PROFILE_STORY_TODAY } from '../../../../dev/fixtures/profile-summary-facts';
import { establishedYearFacts, typicalYearFacts } from '../../../../dev/fixtures/profile-year-recap-facts';
import {
  longBoardNameYearFacts,
  manyBoardsYearFacts,
  sprayWallYearFacts,
  threeBoardYearFacts,
  tiedBoardsYearFacts,
} from '../../../../dev/fixtures/profile-year-top-board-facts';
import type { RecapFormat } from '../recap-page-text';
import { yearTopBoardPageSummary, yearTopBoardPageText } from '../recap-top-board-page-text';

const format = {
  t: (key: string, options?: Record<string, unknown>) =>
    options ? `${key.split('.').at(-1)} ${JSON.stringify(options)}` : key.split('.').at(-1),
  language: 'en-US',
  count: (noun: string, value: number) => `${value} ${noun}`,
  monthName: (month: string) => `month:${month}`,
  shortDate: (date: string) => `date:${date}`,
  grade: () => null,
} as unknown as RecapFormat;

type TopBoardPage = Extract<YearRecapPage, { kind: 'yearTopBoard' }>;

function topBoardPage(facts: ProfileTickFact[]): TopBoardPage {
  const summary = buildProfileSummary({
    facts,
    scope: { period: 'year', year: 2026 },
    timeZone: 'UTC',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
  const page = buildYearRecapPages(summary.yearRecap, summary.scope, PROFILE_STORY_TODAY).find(
    (candidate): candidate is TopBoardPage => candidate.kind === 'yearTopBoard',
  );
  if (!page) {
    throw new Error('the fixture should give a top-board page');
  }
  return page;
}

const percentOf = (value: string) => Number(value.split(' · ')[1]?.replace('%', ''));

describe('yearTopBoardPageText', () => {
  it('names the top board, then each board in the legend with its sends and share', () => {
    const page = topBoardPage(threeBoardYearFacts());
    const text = yearTopBoardPageText(page, format);
    expect(text.headline).toBe('topBoardHeadline {"year":2026,"board":"Kilter Original"}');
    expect(text.runs.find((run) => run.tone === 'strong')?.text).toBe('Kilter Original');
    expect(text.only).toBe(false);
    expect(text.legend.map((row) => row.name)).toEqual(['Kilter Original', 'Tension Mirror', 'MoonBoard 2016']);
    expect(text.legend.map((row) => row.key)).toEqual(text.ring.map((segment) => segment.key));
    expect(text.legend.reduce((sum, row) => sum + percentOf(row.value), 0)).toBe(100);
    expect(text.centre).toBe(`${text.ring[0]?.percent}%`);
    expect(text.share).toBe(
      `topBoardShare {"count":${page.sends},"sends":"${page.board.sends}","total":"${page.sends}"}`,
    );
    expect(text.days).toBe(`overDays {"count":${page.board.climbingDays}}`);
    // Every Kilter send in the fixture is at 40°.
    expect(text.angle).toBe('topBoardAngleAll {"angle":"40°"}');
  });

  it('says a one-board year without "most": the whole ring, no legend rows read', () => {
    const page = topBoardPage(typicalYearFacts());
    const text = yearTopBoardPageText(page, format);
    expect(text.headline).toBe('topBoardHeadlineOnly {"year":2026,"board":"Kilter Original"}');
    expect(text.only).toBe(true);
    expect(text.share).toBe('14 sends');
    expect(text.centre).toBe('100%');
    expect(text.ring).toHaveLength(1);
    expect(yearTopBoardPageSummary(page, format)).not.toContain('topBoardRowA11y');
  });

  it('keeps a long board name whole', () => {
    const text = yearTopBoardPageText(topBoardPage(longBoardNameYearFacts()), format);
    expect(text.headline).toContain('"board":"Quantum Board S Fitness"');
    expect(text.legend[0]?.name).toBe('Quantum Board S Fitness');
  });

  it('puts the board climbed on more days first when the sends tie', () => {
    const page = topBoardPage(tiedBoardsYearFacts());
    const text = yearTopBoardPageText(page, format);
    expect(page.board.sends).toBe(page.board.others[0]?.sends);
    expect(text.legend.map((row) => [row.name, percentOf(row.value)])).toEqual([
      ['Tension Mirror', 50],
      ['Kilter Original', 50],
    ]);
    expect(text.days).toBe('overDays {"count":8}');
  });

  it('folds the small boards into "Other", and more of them when asked for fewer by name', () => {
    const page = topBoardPage(manyBoardsYearFacts());
    expect(yearTopBoardPageText(page, format).legend.map((row) => row.name)).toEqual([
      'Kilter Original',
      'Tension Mirror',
      'topBoardOthers {"count":4}',
    ]);
    expect(yearTopBoardPageText(page, format, 0).legend.map((row) => row.name)).toEqual([
      'Kilter Original',
      'topBoardOthers {"count":5}',
    ]);
  });

  it('calls a Spraywall "Spraywall", never its name or id, with no angle', () => {
    const page = topBoardPage(sprayWallYearFacts());
    const text = yearTopBoardPageText(page, format);
    expect(text.headline).toBe('topBoardHeadlineSpray {"year":2026,"board":"topBoardSpraywall"}');
    expect(text.angle).toBeNull();
    expect(text.legend.map((row) => row.name)).toEqual(['topBoardSpraywall', 'Kilter Original']);
    expect(yearTopBoardPageSummary(page, format)).not.toMatch(/9000001|spray-/);
  });
});

describe('yearTopBoardPageSummary', () => {
  it('reads the headline, the numbers, the angle, then each board once', () => {
    const page = topBoardPage(establishedYearFacts());
    const text = yearTopBoardPageText(page, format);
    expect(yearTopBoardPageSummary(page, format)).toBe(
      [
        text.headline,
        `${text.share} ${text.days}`,
        text.angle,
        ...text.legend.map((row) => row.accessibilityLabel),
      ].join('. '),
    );
    expect(text.legend[1]?.accessibilityLabel).toMatch(
      /^topBoardRowA11y \{"board":"Tension Mirror","sends":"\d+ sends","percent":"\d+%"\}$/,
    );
  });
});
