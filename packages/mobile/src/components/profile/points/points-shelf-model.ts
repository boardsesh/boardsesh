// The Profile's "Your points" shelf (#8409) as plain data. The rung line and
// the progress are the Your points header's own words
// (buildContributionHeader), and a history row is the screen's own row model,
// so the shelf and the screen it opens never disagree.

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
  /** "260 points · 240 to Rung 5". */
  progress: string;
  /** 0..1 of the way from this rung's floor to the next. */
  progressFraction: number;
  /** What the rung row reads out: its two lines. */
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
    progress: header.progress,
    progressFraction: header.progressFraction,
    rowAccessibilityLabel: `${header.title}, ${header.progress}`,
    figures,
    figuresAccessibilityLabel: [header.title, pointsTotal(lifetimePoints, t, locale), thisMonth].join(', '),
    recentRows: recentContributionGroups(recentGroups).map((group) => buildContributionRow(group, t, locale)),
  };
}
