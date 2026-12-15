import { benchmarkSetupKeyOf, type RecapBenchmarksPage } from '@boardsesh/profile-stats';
import {
  benchmarkSetupLabel,
  benchmarkTermOf,
  benchmarkTermOfScope,
} from '../../../lib/profile-benchmarks/benchmark-model';
import type { RecapFormat } from './recap-page-text';

// Every word the benchmarks page shows, in either story, built once so its VoiceOver sentence reads
// what the page draws. Each board keeps its own word: a grade line or a climb on Kilter says
// "Verified", one on Tension says "benchmark"; the headline says "Verified" only when every board
// with a first send in the period is a Kilter (`benchmarkTermOfScope`).

/**
 * The page's words. `gradeLimit` is how many grade lines the page has room for (always at least
 * one); the lines it leaves out join "+N more".
 */
export function benchmarksPageText(
  page: RecapBenchmarksPage,
  format: RecapFormat,
  gradeLimit: number = page.gradeLines.length,
) {
  const { t } = format;
  const verified = benchmarkTermOfScope(null, page.boardTypes) === 'verified';
  const count = page.firstSends;
  let headline: string;
  if (page.period.kind === 'month') {
    const month = format.monthName(page.period.month);
    headline = verified
      ? t('mobile.profileSummary.recap.benchmarksMonthVerified', { count, month })
      : t('mobile.profileSummary.recap.benchmarksMonthBenchmark', { count, month });
  } else {
    const { year } = page.period;
    headline = verified
      ? t('mobile.profileSummary.recap.benchmarksYearVerified', { count, year })
      : t('mobile.profileSummary.recap.benchmarksYearBenchmark', { count, year });
  }
  const shownLines = page.gradeLines.slice(0, Math.max(1, gradeLimit));
  const moreGrades = page.moreGrades + page.gradeLines.length - shownLines.length;
  const grades = shownLines.map((line) => {
    const values = { grade: line.label, setup: benchmarkSetupLabel(line.setup) };
    return {
      key: `${benchmarkSetupKeyOf(line.setup)}:${line.difficulty}`,
      text:
        benchmarkTermOf(line.benchmarkTerm) === 'verified'
          ? t('mobile.profileSummary.recap.benchmarksGradeVerified', values)
          : t('mobile.profileSummary.recap.benchmarksGradeBenchmark', values),
    };
  });
  const { lead } = page;
  return {
    headline,
    grades,
    more: moreGrades > 0 ? t('mobile.profileSummary.recap.benchmarksMore', { count: moreGrades }) : null,
    examples: page.examples.map((example) => ({
      key: `${benchmarkSetupKeyOf(example)}:${example.climbUuid}`,
      name: example.climbName ?? t('mobile.profileSummary.topSends.untitled'),
      grade: example.label,
      // The board and angle first: a Tension climb in a Kilter month reads as one.
      meta: t('mobile.profileSummary.recap.benchmarksExampleMeta', {
        setup: benchmarkSetupLabel(example),
        date: format.shortDate(example.date),
      }),
    })),
    overall: lead
      ? t('mobile.profileSummary.recap.benchmarksOverall', {
          done: lead.done,
          total: lead.total,
          setup: benchmarkSetupLabel(lead.setup),
        })
      : null,
  };
}

const sentences = (...parts: (string | null)[]) => parts.filter((part): part is string => !!part).join('. ');

/** The page in one VoiceOver sentence: the count, the grades finished, each climb, the all-time count. */
export function benchmarksPageSummary(page: RecapBenchmarksPage, format: RecapFormat): string {
  const text = benchmarksPageText(page, format);
  return sentences(
    text.headline,
    ...text.grades.map((line) => line.text),
    text.more,
    ...text.examples.map((example) => sentences(example.name, example.grade, example.meta)),
    text.overall,
  );
}
