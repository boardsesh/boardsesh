// The Profile's Points shelf (#8409) as plain data. The rung title, the
// progress fraction and the next rung's words are the Your points header's own
// (buildContributionHeader), and a history row is the screen's own row model,
// so the shelf and the screen it opens never disagree. Below the first rung the
// shelf has its own second line: "12 points · 13 to go", or what earns points
// before the first one.

import { LIFETIME_PERIOD } from '@boardsesh/contribution-points';
import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import {
  buildContributionRow,
  formatCount,
  pointsTotal,
  type ContributionRowModel,
  type Translate,
} from '../../contributions/contribution-row-model';
import { buildContributionHeader } from '../../contributions/contributions-view-model';

/** How many history rows the `recent` look shows under the rung. */
export const POINTS_SHELF_RECENT_ROWS = 2;

export type PointsShelfFigure = { key: 'rung' | 'points' | 'thisMonth'; value: string; caption: string };

export type PointsShelfModel = {
  /** "Rung 4", or "First rung at 25 points" below the first rung. */
  title: string;
  /** "260 points · 240 to Rung 5"; "12 points · 13 to go" or what earns points below the first rung. */
  progress: string;
  /** 0..1 of the way from this rung's floor to the next. */
  progressFraction: number;
  /** The rung row as one element: "Rung 4, 260 points, 240 to Rung 5. Opens your points." */
  rowAccessibilityLabel: string;
  /** Rung, Points and This month, for the `figures` look. */
  figures: readonly PointsShelfFigure[];
  figuresAccessibilityLabel: string;
  /** The newest history rows, for the `recent` look. */
  recentRows: readonly ContributionRowModel[];
};

/**
 * The newest dated groups first. The server sends the "All time" invite
 * groups at the top of page 1; they only fill in when nothing dated is there.
 */
export function recentContributionGroups(
  groups: readonly ContributionHistoryGroup[],
  count: number = POINTS_SHELF_RECENT_ROWS,
): ContributionHistoryGroup[] {
  const dated = groups.filter((group) => group.period !== LIFETIME_PERIOD);
  const lifetime = groups.filter((group) => group.period === LIFETIME_PERIOD);
  return [...dated, ...lifetime].slice(0, count);
}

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

export function buildPointsShelfModel(
  standing: ContributionStanding,
  recentGroups: readonly ContributionHistoryGroup[],
  t: Translate,
  locale: string,
): PointsShelfModel {
  const header = buildContributionHeader(standing, t, locale);
  const { rung, lifetimePoints, pointsThisMonth } = standing;
  const figures: PointsShelfFigure[] = [
    // Below the first rung there is no "Rung 0": a dash holds the column.
    { key: 'rung', value: rung == null ? '–' : formatCount(rung, locale), caption: t('shelf.rung') },
    { key: 'points', value: formatCount(lifetimePoints, locale), caption: t('shelf.points') },
    {
      key: 'thisMonth',
      value:
        pointsThisMonth > 0
          ? t('row.points', { points: formatCount(pointsThisMonth, locale) })
          : formatCount(0, locale),
      caption: t('shelf.thisMonth'),
    },
  ];
  const thisMonth = t('shelf.thisMonthA11y', {
    count: pointsThisMonth,
    points: formatCount(pointsThisMonth, locale),
  });
  return {
    title: header.title,
    ...rungLines(standing, header.progress, t, locale),
    progressFraction: header.progressFraction,
    figures,
    figuresAccessibilityLabel: [header.title, pointsTotal(lifetimePoints, t, locale), thisMonth].join(', '),
    recentRows: recentContributionGroups(recentGroups).map((group) => buildContributionRow(group, t, locale)),
  };
}
