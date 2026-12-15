import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { getBoardCapabilities } from '@boardsesh/board-config';
import { useMemo } from 'react';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import {
  benchmarkModelOf,
  benchmarkSetupLabel,
  benchmarkTermOf,
  type BenchmarkModel,
  type BenchmarkTerm,
} from '../../../lib/profile-benchmarks/benchmark-model';
import { useProfileFormat } from '../use-profile-format';

/** The answer as the card and detail screen draw it, grades in the climber's format. */
export function useBenchmarkModel(data: ProfileBenchmarksData | null): BenchmarkModel | null {
  const { formatGradeByDifficultyId } = useGradeFormat();
  return useMemo(
    () =>
      benchmarkModelOf(
        data,
        (difficulty, boardType) => formatGradeByDifficultyId(difficulty, boardType) ?? String(difficulty),
      ),
    [data, formatGradeByDifficultyId],
  );
}

/** The card's and screen's title in the board's own word: "Verified" on Kilter, "Benchmarks" elsewhere. */
export function useBenchmarkTitle(term: BenchmarkTerm): string {
  const { t } = useProfileFormat();
  return term === 'verified'
    ? t('mobile.profileSummary.benchmarks.titleVerified')
    : t('mobile.profileSummary.benchmarks.titleBenchmark');
}

/** The term a board uses, for a title drawn before its answer arrives. Null (every board) reads "Benchmarks". */
export function benchmarkTermOfBoard(boardType: string | null): BenchmarkTerm {
  return boardType ? benchmarkTermOf(getBoardCapabilities(boardType).benchmarkTerm) : 'benchmark';
}

/**
 * The term for a Profile scope, where no answer is at hand (Edit sections): the scope's board, or
 * with every board in scope the climber's boards when they all use one word. A Kilter-only climber
 * reads "Verified"; anyone with a second board reads "Benchmarks".
 */
export function benchmarkTermOfScope(scopeBoardType: string | null, boardTypes: readonly string[]): BenchmarkTerm {
  if (scopeBoardType) {
    return benchmarkTermOfBoard(scopeBoardType);
  }
  return boardTypes.length > 0 && boardTypes.every((boardType) => benchmarkTermOfBoard(boardType) === 'verified')
    ? 'verified'
    : 'benchmark';
}

export type BenchmarkText = {
  title: string;
  headline: string;
  /** The overall count, then the setup it is for on its own line: "71 of 420 benchmarks", "Kilter Original · 40°". */
  subline: string;
  /** The overall count alone: the detail screen's sub-line, where the picker names the setup. */
  overall: string;
  setupLabel: string;
};

/** What the card and the detail screen say in words, so the two never disagree. */
export function useBenchmarkText(model: BenchmarkModel | null): BenchmarkText | null {
  const { t } = useProfileFormat();
  const title = useBenchmarkTitle(model?.term ?? 'benchmark');
  return useMemo(() => {
    if (!model) {
      return null;
    }
    const verified = model.term === 'verified';
    const { headline: shape, overall } = model;
    let headline: string;
    switch (shape.kind) {
      case 'progress': {
        const values = { done: shape.done, total: shape.total, grade: shape.grade };
        headline = verified
          ? t('mobile.profileSummary.benchmarks.headlineVerified', values)
          : t('mobile.profileSummary.benchmarks.headlineBenchmark', values);
        break;
      }
      case 'complete':
        headline = verified
          ? t('mobile.profileSummary.benchmarks.completeVerified', { grade: shape.grade })
          : t('mobile.profileSummary.benchmarks.completeBenchmark', { grade: shape.grade });
        break;
    }
    const overallText = verified
      ? t('mobile.profileSummary.benchmarks.overallVerified', overall)
      : t('mobile.profileSummary.benchmarks.overallBenchmark', overall);
    const setupLabel = benchmarkSetupLabel(model.setup);
    return {
      title,
      headline,
      subline: t('mobile.profileSummary.benchmarks.subline', { overall: overallText, setup: setupLabel }),
      overall: overallText,
      setupLabel,
    };
  }, [model, t, title]);
}
