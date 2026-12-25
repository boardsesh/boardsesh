// The Profile's Points shelf (#8409) as plain data. The rung title, the
// progress fraction and the next rung's words are the Your points header's own
// (buildContributionHeader), so the shelf and the screen it opens never
// disagree. Below the first rung the shelf has its own second line: "12 points
// · 13 to go", or what earns points before the first one.

import type { ContributionStanding } from '@boardsesh/graphql/operations';
import { formatCount, type Translate } from '../../contributions/contribution-row-model';
import { buildContributionHeader } from '../../contributions/contributions-view-model';

export type PointsShelfModel = {
  /** "Rung 4", or "First rung at 25 points" below the first rung. */
  title: string;
  /** "260 points · 240 to Rung 5"; "12 points · 13 to go" or what earns points below the first rung. */
  progress: string;
  /** 0..1 of the way from this rung's floor to the next. */
  progressFraction: number;
  /** The rung row as one element: "Rung 4, 260 points, 240 to Rung 5. Opens your points." */
  rowAccessibilityLabel: string;
};

type RungLines = Pick<PointsShelfModel, 'progress' | 'rowAccessibilityLabel'>;

/**
 * The second line and the row's one accessibility label. Below the first rung
 * the title already names it ("First rung at 25 points"), so neither repeats
 * "Rung 1": the line counts what is left, or says what earns points at 0.
 */
function rungLines(standing: ContributionStanding, headerProgress: string, t: Translate, locale: string): RungLines {
  const { rung, lifetimePoints, nextRungAt } = standing;
  const points = formatCount(lifetimePoints, locale);
  const remaining = formatCount(Math.max(nextRungAt - lifetimePoints, 0), locale);
  if (rung != null) {
    return {
      progress: headerProgress,
      rowAccessibilityLabel: t('shelf.rungA11y', { count: lifetimePoints, rung, points, remaining, next: rung + 1 }),
    };
  }
  const first = formatCount(nextRungAt, locale);
  if (lifetimePoints <= 0) {
    return {
      progress: t('shelf.earnPoints'),
      rowAccessibilityLabel: t('shelf.firstRungEmptyA11y', { first }),
    };
  }
  return {
    progress: t('shelf.firstRungProgress', { count: lifetimePoints, points, remaining }),
    rowAccessibilityLabel: t('shelf.firstRungA11y', { count: lifetimePoints, first, points, remaining }),
  };
}

export function buildPointsShelfModel(standing: ContributionStanding, t: Translate, locale: string): PointsShelfModel {
  const header = buildContributionHeader(standing, t, locale);
  return {
    title: header.title,
    ...rungLines(standing, header.progress, t, locale),
    progressFraction: header.progressFraction,
  };
}
