import type { TFunction } from 'i18next';
import type { Grade } from '@boardsesh/shared-schema';
import { getBaseFilterParts, formatFilterSummary } from '@boardsesh/climb-filters';
import { DEFAULT_FILTERS, type ClimbFilters } from './climb-filter-types';
import { buildFilterLabels, buildSortLabel, formatSettersLabel } from './filter-labels';
import { gradeBoundLabels, type NamedGradeStop } from './grade-stops';

export function getFilterSummary(
  filters: ClimbFilters,
  searchText: string,
  grades: Grade[] | undefined,
  t: TFunction<'climbs'>,
  /**
   * The range rail's stops (`buildGradeRailStops`). Given, the grade bound is
   * named as the rail's chips name it (`gradeBoundLabels`): a pick of a grouped
   * stop reads "V0" and not "4a/V0–4c/V0", and a bound that covers only part of
   * a group names its grade precisely. Without them a grade keeps its raw scale
   * name.
   */
  gradeStops?: readonly NamedGradeStop[],
): string {
  const baseLabels = buildFilterLabels(t);
  // `getBaseFilterParts` names a bound end by looking its grade up by id, so
  // the two ends' grades are renamed here. With both ends on one id the two rail
  // labels are the same by construction.
  const railLabels =
    grades && gradeStops
      ? gradeBoundLabels(gradeStops, { minGradeId: filters.minGrade, maxGradeId: filters.maxGrade })
      : undefined;
  const namedGrades =
    grades && railLabels
      ? grades.map((grade) => {
          if (grade.difficultyId === filters.minGrade && railLabels.min) {
            return { ...grade, name: railLabels.min };
          }
          if (grade.difficultyId === filters.maxGrade && railLabels.max) {
            return { ...grade, name: railLabels.max };
          }
          return grade;
        })
      : grades;
  const labels = {
    ...baseLabels,
    setters: (count: number) =>
      filters.setter != null && count === filters.setter.length
        ? formatSettersLabel(filters.setter, baseLabels, t)
        : baseLabels.setters(count),
  };
  const parts = getBaseFilterParts(
    {
      // Only include grade bounds when grades data is available — without it
      // getGradeName falls back to "#N" which is uninformative to the user.
      minGrade: grades != null ? filters.minGrade : undefined,
      maxGrade: grades != null ? filters.maxGrade : undefined,
      minAscents: filters.minAscents,
      minRating: filters.minRating,
      sortBy: filters.sortBy,
      defaultSortBy: DEFAULT_FILTERS.sortBy,
      name: searchText,
      setter: filters.setter,
      onlyFollowedAuthors: filters.onlyFollowedAuthors,
      gradeAccuracy: filters.gradeAccuracy,
      onlyTallClimbs: filters.onlyTallClimbs,
      onlyWideClimbs: filters.onlyWideClimbs,
      onlyWithBetaVideos: filters.onlyWithBetaVideos,
      betaVideoFilter: filters.betaVideoFilter,
      includeOtherAngles: filters.includeOtherAngles,
      status: filters.status,
      hideAttempted: filters.hideAttempted,
      hideCompleted: filters.hideCompleted,
      showOnlyAttempted: filters.showOnlyAttempted,
      showOnlyCompleted: filters.showOnlyCompleted,
      // Personal rating (#2645). Without these a rating-only search saves its
      // recent pill under the generic "Filters" title, and two different star
      // minimums become indistinguishable pills.
      minUserRating: filters.minUserRating,
      onlyRatedByMe: filters.onlyRatedByMe,
      onlyFavorited: filters.onlyFavorited,
    },
    namedGrades ?? [],
    labels,
    buildSortLabel(t),
  );

  return formatFilterSummary(parts, labels) ?? t('mobile.filter.title');
}

/**
 * Variant-aware active-filter summary for the Climbs screen. Material renders it
 * as a quick chip (up to 2 parts, then "+N more"); the glass variant uses it as
 * the screen title, fitting whole parts within a character budget (the title
 * wraps to two lines) before "+N more". Returns null when there are no parts.
 */
export function buildClimbFilterSummary(params: {
  labels: string[];
  isMaterial: boolean;
  maxChars: number;
  more: (count: number) => string;
}): string | null {
  const { labels, isMaterial, maxChars, more } = params;
  if (labels.length === 0) {
    return null;
  }
  return isMaterial ? formatFilterSummary(labels, { more }, 2) : formatFilterSummary(labels, { more }, null, maxChars);
}
