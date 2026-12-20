// The benchmarks page's words: each board keeps its own word for a benchmark, the headline says
// "Verified" only when every board with a first send is a Kilter, and VoiceOver's sentence reads
// everything the page draws, in the order it draws it.
import { buildRecapBenchmarks, type BenchmarkPeriod, type RecapBenchmarksPage } from '@boardsesh/profile-stats';
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { describe, expect, it } from 'vitest';
import {
  RECAP_BENCHMARKS_KILTER_DECEMBER,
  RECAP_BENCHMARKS_TENSION_DECEMBER,
  RECAP_BENCHMARKS_YEAR,
} from '../../../../dev/fixtures/profile-recap-benchmarks-data';
import { benchmarksPageSummary, benchmarksPageText } from '../recap-benchmarks-page-text';
import type { RecapFormat } from '../recap-page-text';

const format = {
  t: (key: string, options?: Record<string, unknown>) =>
    options ? `${key.split('.').at(-1)} ${JSON.stringify(options)}` : key.split('.').at(-1),
  language: 'en-US',
  count: (_noun: string, value: number) => String(value),
  monthName: (month: string) => `month:${month}`,
  shortDate: (date: string) => `date:${date}`,
  grade: () => null,
} as unknown as RecapFormat;

const DECEMBER: BenchmarkPeriod = { kind: 'month', month: '2026-12' };

function pageOf(facts: ProfileBenchmarksData, period: BenchmarkPeriod): RecapBenchmarksPage {
  const benchmarks = buildRecapBenchmarks({ facts, gradeFormat: 'v-grade' }, period);
  if (!benchmarks) {
    throw new Error('the fixture should give a benchmarks page');
  }
  return { kind: 'benchmarks', ...benchmarks };
}

describe('benchmarksPageText', () => {
  it('says "benchmarks" for Tension first sends in a Kilter-heavy month, with the Tension board named', () => {
    const text = benchmarksPageText(pageOf(RECAP_BENCHMARKS_TENSION_DECEMBER, DECEMBER), format);
    expect(text.headline).toBe('benchmarksMonthBenchmark {"count":2,"month":"month:2026-12"}');
    expect(text.grades).toEqual([]);
    expect(text.more).toBeNull();
    expect(text.examples.map(({ name, grade }) => [name, grade])).toEqual([
      ['Slate Ladder', 'V5'],
      ['Low Tide', 'V4'],
    ]);
    expect(text.examples[0]?.meta).toMatch(
      /^benchmarksExampleMeta \{"setup":"Tension[^"]* · 40°","date":"date:2026-12-09"\}$/,
    );
    expect(text.overall).toMatch(/^benchmarksOverall \{"done":14,"total":212,"setup":"Tension[^"]* · 40°"\}$/);
  });

  it('says "Verified" when every board with a first send is a Kilter, on the headline and the grade line', () => {
    const text = benchmarksPageText(pageOf(RECAP_BENCHMARKS_KILTER_DECEMBER, DECEMBER), format);
    expect(text.headline).toBe('benchmarksMonthVerified {"count":4,"month":"month:2026-12"}');
    expect(text.grades.map((line) => line.text)).toEqual([
      expect.stringMatching(/^benchmarksGradeVerified \{"grade":"V3\+","setup":"Kilter[^"]* · 40°"\}$/),
    ]);
  });

  it('keeps each line on its board word in a mixed year, caps the lines and counts the rest', () => {
    const text = benchmarksPageText(pageOf(RECAP_BENCHMARKS_YEAR, { kind: 'year', year: 2026 }), format);
    expect(text.headline).toBe('benchmarksYearBenchmark {"count":50,"year":2026}');
    expect(text.grades).toHaveLength(3);
    expect(text.grades[0]?.text).toMatch(/^benchmarksGradeVerified \{"grade":"V4\+","setup":"Kilter/);
    expect(text.more).toBe('benchmarksMore {"count":3}');
    expect(new Set(text.grades.map((line) => line.key)).size).toBe(3);
  });

  it('folds the grade lines a crowded page leaves out into "+N more", keeping the hardest', () => {
    const page = pageOf(RECAP_BENCHMARKS_YEAR, { kind: 'year', year: 2026 });
    const text = benchmarksPageText(page, format, 1);
    expect(text.grades).toHaveLength(1);
    expect(text.grades[0]?.text).toContain('"grade":"V4+"');
    expect(text.more).toBe('benchmarksMore {"count":5}');
    expect(benchmarksPageText(page, format, 0).grades).toHaveLength(1);
    // VoiceOver still reads every line.
    expect(benchmarksPageSummary(page, format)).toContain('"grade":"V2"');
  });
});

describe('benchmarksPageSummary', () => {
  it('reads the headline, the grades, each climb and the all-time count, in that order', () => {
    const page = pageOf(RECAP_BENCHMARKS_KILTER_DECEMBER, DECEMBER);
    const text = benchmarksPageText(page, format);
    const summary = benchmarksPageSummary(page, format);
    const order = [text.headline, text.grades[0]?.text, 'Night Shift', 'Bramble', 'Static Line', text.overall].map(
      (part) => summary.indexOf(part ?? '\u0000'),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });
});
