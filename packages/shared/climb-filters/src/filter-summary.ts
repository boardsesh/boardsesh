import type { Grade } from '@boardsesh/shared-schema';
import { getGradeName } from './grade-lookup';
import { flagsToProgress, type ProgressFilter } from './progress-filter';
import { selectedClimbRules } from './climb-rule-filter';

export type FilterSummaryLabels = {
  gradeRange: (min: string, max: string) => string;
  gradeMin: (grade: string) => string;
  gradeMax: (grade: string) => string;
  ascents: (count: number) => string;
  rating: (count: number) => string;
  more: (count: number) => string;
  // Optional — only emit a summary part when a label is supplied. Callers that
  // never set these fields can omit them.
  setters?: (count: number) => string;
  onlyFollowedAuthors?: () => string;
  gradeAccuracy?: (value: string) => string;
  tallOnly?: () => string;
  wideOnly?: () => string;
  betaOnly?: () => string;
  // The selected climb rules (already in display order and known), e.g. "Footless".
  climbRules?: (rules: string[]) => string;
  otherAngles?: () => string;
  status?: (kind: 'drafts' | 'established' | 'projects') => string;
  hideAttempted?: () => string;
  hideCompleted?: () => string;
  showOnlyAttempted?: () => string;
  showOnlyCompleted?: () => string;
  // When supplied, the four tick flags collapse into a single "Your progress"
  // part (e.g. "Projects") instead of one part per flag. Callers on the old
  // four-switch model omit this and keep the per-flag parts above.
  progress?: (value: Exclude<ProgressFilter, 'all'>) => string;
  // The user's own rating (auth-gated). Optional like the fields above — only
  // callers that expose the personal-rating controls supply these.
  myRating?: (count: number) => string;
  onlyRatedByMe?: () => string;
  // Only the climbs on the climber's Climb later list (auth-gated).
  liked?: () => string;
};

export type BaseFilters = {
  minGrade?: number;
  maxGrade?: number;
  minAscents?: number;
  minRating?: number;
  sortBy?: string;
  defaultSortBy?: string;
  name?: string;
  setter?: string[];
  onlyFollowedAuthors?: boolean;
  gradeAccuracy?: string;
  onlyTallClimbs?: boolean;
  onlyWideClimbs?: boolean;
  onlyWithBetaVideos?: boolean;
  climbRules?: readonly string[];
  includeOtherAngles?: boolean;
  status?: 'any' | 'drafts' | 'established' | 'projects';
  hideAttempted?: boolean;
  hideCompleted?: boolean;
  showOnlyAttempted?: boolean;
  showOnlyCompleted?: boolean;
  minUserRating?: number;
  onlyRatedByMe?: boolean;
  onlyFavorited?: boolean;
};

// Web suppresses minAscents >= 2 when the "Established" status chip is active
// (see getQualityPanelSummary in search-summary-utils.ts). This shared function
// does not apply that dedup — web callers should filter parts before formatting.
export function getBaseFilterParts(
  filters: BaseFilters,
  grades: Grade[],
  labels: FilterSummaryLabels,
  sortLabel?: (sortBy: string) => string | undefined,
): string[] {
  const parts: string[] = [];
  if (filters.onlyFollowedAuthors && labels.onlyFollowedAuthors) {
    parts.push(labels.onlyFollowedAuthors());
  }

  if (filters.name && filters.name.length > 0) {
    parts.push(`"${filters.name}"`);
  }

  if (filters.minGrade != null && filters.maxGrade != null) {
    // A single selected grade (min == max) reads as the bare grade name ("V6"),
    // not a "V6–V6" range. The grade name is scale text, so it needs no label.
    if (filters.minGrade === filters.maxGrade) {
      parts.push(getGradeName(filters.minGrade, grades));
    } else {
      parts.push(labels.gradeRange(getGradeName(filters.minGrade, grades), getGradeName(filters.maxGrade, grades)));
    }
  } else if (filters.minGrade != null) {
    parts.push(labels.gradeMin(getGradeName(filters.minGrade, grades)));
  } else if (filters.maxGrade != null) {
    parts.push(labels.gradeMax(getGradeName(filters.maxGrade, grades)));
  }

  if (filters.sortBy && filters.defaultSortBy && filters.sortBy !== filters.defaultSortBy && sortLabel) {
    const label = sortLabel(filters.sortBy);
    if (label) {
      parts.push(label);
    }
  }

  if (filters.minAscents != null) {
    parts.push(labels.ascents(filters.minAscents));
  }

  if (filters.minRating != null) {
    parts.push(labels.rating(filters.minRating));
  }

  if (filters.minUserRating != null && labels.myRating) {
    parts.push(labels.myRating(filters.minUserRating));
  }

  if (filters.onlyRatedByMe && labels.onlyRatedByMe) {
    parts.push(labels.onlyRatedByMe());
  }

  if (filters.setter != null && filters.setter.length > 0 && labels.setters) {
    parts.push(labels.setters(filters.setter.length));
  }

  if (filters.gradeAccuracy != null && labels.gradeAccuracy) {
    parts.push(labels.gradeAccuracy(filters.gradeAccuracy));
  }

  if (filters.onlyTallClimbs && labels.tallOnly) {
    parts.push(labels.tallOnly());
  }

  if (filters.onlyWideClimbs && labels.wideOnly) {
    parts.push(labels.wideOnly());
  }

  if (filters.onlyWithBetaVideos && labels.betaOnly) {
    parts.push(labels.betaOnly());
  }

  const climbRules = selectedClimbRules(filters);
  if (climbRules.length > 0 && labels.climbRules) {
    parts.push(labels.climbRules(climbRules));
  }

  if (filters.includeOtherAngles && labels.otherAngles) {
    parts.push(labels.otherAngles());
  }

  // 'any' is the catch-all default and 'established' overlaps the usual
  // "non-draft, non-project" result set — neither produces a part.
  if ((filters.status === 'drafts' || filters.status === 'projects') && labels.status) {
    parts.push(labels.status(filters.status));
  }

  if (filters.onlyFavorited && labels.liked) {
    parts.push(labels.liked());
  }

  // Progress: a `progress` label collapses the four flags into one part; without
  // it, fall back to one part per active flag (the old four-switch model).
  if (labels.progress) {
    const progress = flagsToProgress(filters);
    if (progress !== 'all') {
      parts.push(labels.progress(progress));
    }
  } else {
    if (filters.hideAttempted && labels.hideAttempted) {
      parts.push(labels.hideAttempted());
    }

    if (filters.hideCompleted && labels.hideCompleted) {
      parts.push(labels.hideCompleted());
    }

    if (filters.showOnlyAttempted && labels.showOnlyAttempted) {
      parts.push(labels.showOnlyAttempted());
    }

    if (filters.showOnlyCompleted && labels.showOnlyCompleted) {
      parts.push(labels.showOnlyCompleted());
    }
  }

  return parts;
}

const SUMMARY_SEPARATOR = ' · ';

export function formatFilterSummary(
  parts: string[],
  labels: Pick<FilterSummaryLabels, 'more'>,
  maxParts: number | null = 2,
  maxChars?: number | null,
): string | null {
  if (parts.length === 0) {
    return null;
  }

  // Character-budget mode (takes precedence over maxParts): include whole parts
  // until the next one would push the joined string past maxChars, then summarise
  // the rest as "+N more". The "+N more" suffix is appended beyond the budget, so
  // the rendered string can exceed maxChars by a separator plus the suffix — the
  // budget governs the parts, not the final length. Always keeps the first part
  // (so it never collapses to just "+N more"); and a single hidden part is shown
  // in full instead of "+1 more" — that suffix is no shorter than the part it
  // would replace and only loses information.
  if (maxChars != null) {
    const included: string[] = [];
    let length = 0;
    for (const part of parts) {
      const nextLength = included.length === 0 ? part.length : length + SUMMARY_SEPARATOR.length + part.length;
      if (included.length > 0 && nextLength > maxChars) {
        break;
      }
      included.push(part);
      length = nextLength;
    }
    const remaining = parts.length - included.length;
    if (remaining <= 1) {
      return parts.join(SUMMARY_SEPARATOR);
    }
    return `${included.join(SUMMARY_SEPARATOR)}${SUMMARY_SEPARATOR}${labels.more(remaining)}`;
  }

  if (maxParts == null || parts.length <= maxParts) {
    return parts.join(SUMMARY_SEPARATOR);
  }

  const remaining = parts.length - maxParts;
  return `${parts.slice(0, maxParts).join(SUMMARY_SEPARATOR)}${SUMMARY_SEPARATOR}${labels.more(remaining)}`;
}
