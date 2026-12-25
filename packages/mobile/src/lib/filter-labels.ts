// Shared i18n label builders for the climbs filter summary string and the
// removable filter tokens. Kept in one place so the summary (recent pills) and
// the active-filter token chips never word a filter differently.

import type { TFunction } from 'i18next';
import { CLIMB_CHARACTERISTICS } from '@boardsesh/shared-schema';
import {
  gradeAccuracyBucket,
  type FilterSummaryLabels,
  type ProgressFilter,
  type SortOption,
} from '@boardsesh/climb-filters';

// The four per-user tick flags collapse into one "Your progress" value, so the
// summary/token labels expose a single `progress` label instead of one label per
// flag. This builder always populates every field except those four, so the
// return type omits them from the otherwise-`Required` shape — the token builder
// can then index the labels without `&& labels.x` guards that would silently
// drop a token if a field were ever forgotten (a real bug) rather than absent by
// design.
type ClimbFilterLabels = Omit<
  Required<FilterSummaryLabels>,
  'hideAttempted' | 'hideCompleted' | 'showOnlyAttempted' | 'showOnlyCompleted'
>;

/**
 * Label for a "Your progress" value. Literal `t` keys (the i18n linter forbids
 * `t(variable)`), sourced once here so the sheet chips, the persistent chip row,
 * and the filter summary / tokens never word the selector differently.
 */
export function progressFilterLabel(value: ProgressFilter, t: TFunction<'climbs'>): string {
  switch (value) {
    case 'all':
      return t('mobile.filter.progress.all');
    case 'untried':
      return t('mobile.filter.progress.untried');
    case 'projects':
      return t('mobile.filter.progress.projects');
    case 'sent':
      return t('mobile.filter.progress.sent');
    case 'unsent':
      return t('mobile.filter.progress.unsent');
  }
}

/**
 * Label for a climb rule in the Rules filter (#5533), by its token. Spelled out
 * ("No kickboard"), not the row badge's "No KB", because a filter chip has room
 * and a climber picking a rule should not have to decode it. Literal `t` keys
 * for the i18n linter; an unknown token reads as itself.
 */
export function climbRuleFilterLabel(rule: string, t: TFunction<'climbs'>): string {
  switch (rule) {
    case CLIMB_CHARACTERISTICS.METHOD_FOOTLESS:
      return t('mobile.filter.rules.footless');
    case CLIMB_CHARACTERISTICS.METHOD_FOOTLESS_KICKBOARD:
      return t('mobile.filter.rules.footlessKickboard');
    case CLIMB_CHARACTERISTICS.NO_KICKBOARD:
      return t('mobile.filter.rules.noKickboard');
    case CLIMB_CHARACTERISTICS.NO_MATCH:
      return t('mobile.filter.rules.noMatch');
    default:
      return rule;
  }
}

export function buildFilterLabels(t: TFunction<'climbs'>): ClimbFilterLabels {
  return {
    // Both ends reading the same is one grade, not a range: a rail chip can
    // cover several grade ids ("V0" is 4a to 4c under V grades), so a bound with
    // two different ids can still be a single "V0".
    gradeRange: (min, max) => (min === max ? min : t('mobile.search.gradeRange', { min, max })),
    gradeMin: (grade) => t('mobile.search.gradeMin', { grade }),
    gradeMax: (grade) => t('mobile.search.gradeMax', { grade }),
    ascents: (count) => t('mobile.search.ascents', { count }),
    rating: (count) => t('mobile.search.rating', { count }),
    // The user's own stars. Prefixed ("My 4+ ⭐") so a receipt row carrying both
    // rating filters can't be read as two community thresholds.
    myRating: (count) => t('mobile.search.myRating', { count }),
    onlyRatedByMe: () => t('mobile.filter.ratedByMeShort'),
    // The Climb later collection, stored as `liked`: the list's own name, shared
    // by the chip, the summary and the token.
    liked: () => t('common:climbLater.title'),
    onlyFollowedAuthors: () => t('authors.followingClimbs'),
    more: (count) => t('mobile.search.more', { count }),
    // i18n-keep mobile.search.settersCount
    setters: (count) => t('mobile.search.settersCount', { count }),
    // i18n-keep mobile.filter.accuracy.off mobile.filter.accuracy.loose mobile.filter.accuracy.moderate mobile.filter.accuracy.tight
    gradeAccuracy: (value) => t(`mobile.filter.accuracy.${gradeAccuracyBucket(value)}`),
    // Summary form drops the "only" wording the toggle rows use ("Tall climbs
    // only" → "Tall climbs"), keeping the filter summary / tokens compact.
    tallOnly: () => t('mobile.filter.tallClimbs'),
    wideOnly: () => t('mobile.filter.wideClimbs'),
    betaOnly: () => t('mobile.filter.betaVideosShort'),
    // One part for the whole "match any" selection: "Footless, Campus".
    climbRules: (rules) => rules.map((rule) => climbRuleFilterLabel(rule, t)).join(', '),
    // Already short, so the switch row and the summary / token share one label.
    otherAngles: () => t('mobile.filter.otherAngles'),
    // The community `projects` status now reads as "Unrepeated" (matching the
    // Popularity bucket that writes it), so it never collides with the personal
    // "Projects" progress value. Drafts/established keep their own status labels.
    // i18n-keep mobile.filter.status.drafts mobile.filter.status.established
    status: (kind) =>
      kind === 'projects' ? t('mobile.filter.popularityUnrepeated') : t(`mobile.filter.status.${kind}`),
    // A single part for the collapsed progress selector (getBaseFilterParts reads
    // the current value via flagsToProgress); 'all' is never passed here.
    progress: (value) => progressFilterLabel(value, t),
  };
}

export function formatSettersLabel(
  setters: readonly string[],
  labels: Pick<Required<FilterSummaryLabels>, 'setters'>,
  t: TFunction<'climbs'>,
): string {
  // i18n-keep mobile.search.setterName
  return setters.length === 1 ? t('mobile.search.setterName', { setter: setters[0] }) : labels.setters(setters.length);
}

export function buildSortLabel(t: TFunction<'climbs'>): (sortBy: string) => string | undefined {
  const sortLabels: Record<SortOption, string> = {
    ascents: t('mobile.filter.sort.ascents'),
    quality: t('mobile.filter.sort.quality'),
    difficulty: t('mobile.filter.sort.difficulty'),
    name: t('mobile.filter.sort.name'),
    popular: t('mobile.filter.sort.popular'),
    creation: t('mobile.filter.sort.creation'),
    random: t('mobile.filter.sort.random'),
  };
  return (sortBy: string) => sortLabels[sortBy as SortOption];
}
