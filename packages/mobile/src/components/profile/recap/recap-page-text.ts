import type { RecapKind, RecapPage } from '@boardsesh/profile-stats';
import { getCachedDateTimeFormat, getCachedNumberFormat } from '../../../lib/intl-formatter-cache';
import { mergeGradeRows, modalGrades, type GradeBar } from '../modal-grades';
import type { useProfileFormat } from '../use-profile-format';

// Every word the recap pages show, built once per page so a page's VoiceOver summary reads the
// same text the page draws. Grades are facts about where the sends sit, never progress.

export type RecapFormat = Pick<
  ReturnType<typeof useProfileFormat>,
  't' | 'language' | 'count' | 'monthName' | 'shortDate' | 'grade'
>;

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;

/** The parts of a top send the page names; the art is drawn from the full card item. */
export type RecapClimbText = {
  climbName: string | null;
  difficulty: number;
  boardType: string;
  angle: number;
  date: string;
};

export function recapNumber(value: number, format: RecapFormat): string {
  return getCachedNumberFormat(format.language).format(value);
}

/** "December" for a full recap, "So far" for the shorter one. */
export function eyebrowOf(kind: RecapKind, month: string, format: RecapFormat): string {
  const { t } = format;
  return kind === 'full' ? format.monthName(month) : t('mobile.profileSummary.recap.soFar');
}

/** The player's name for VoiceOver: "Your December recap". */
export function recapTitle(kind: RecapKind, month: string, format: RecapFormat): string {
  const { t } = format;
  return kind === 'full'
    ? t('mobile.profileSummary.recap.titleMonth', { month: format.monthName(month) })
    : t('mobile.profileSummary.recap.titleSoFar');
}

/** The title page's and the closing page's lead: "14", "sends", "over 9 days". */
export function sendsLead(sends: number, climbingDays: number, format: RecapFormat) {
  const { t } = format;
  return {
    number: recapNumber(sends, format),
    noun: t('mobile.profileSummary.recap.sendsNoun', { count: sends }),
    caption: t('mobile.profileSummary.recap.overDays', { count: climbingDays }),
  };
}

export function sendsPageText(page: PageOf<'sends'>, format: RecapFormat) {
  return {
    eyebrow: eyebrowOf(page.recapKind, page.month, format),
    ...sendsLead(page.sends, page.climbingDays, format),
  };
}

export function sessionsPageText(page: PageOf<'sessions'>, format: RecapFormat) {
  const { t } = format;
  const month = format.monthName(page.month);
  const days = page.days.climbedDates.map((date) => format.shortDate(date)).join(', ');
  return {
    headline: t('mobile.profileSummary.days.headline', {
      days: format.count('days', page.climbingDays),
      month,
    }),
    subline: t('mobile.profileSummary.recap.sessions', { count: page.sessions }),
    gridSummary: t('mobile.profileSummary.days.gridA11y', { month, days }),
  };
}

/** "Friday, Dec 12": the busiest day reads as a day of the week. */
export function weekdayDate(date: string, language: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return getCachedDateTimeFormat(language, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
}

export function weeksPageText(page: PageOf<'weeks'>, format: RecapFormat) {
  const { t } = format;
  const { busiestDay } = page;
  return {
    eyebrow: t('mobile.profileSummary.recap.weeksTitle'),
    weeks: page.weeks.map((week) => {
      const date = format.shortDate(week.firstDate);
      return {
        key: week.firstDate,
        label: date,
        sends: week.sends,
        // A week still to come is "not yet", never a zero.
        upcoming: week.upcoming,
        count: week.upcoming ? t('mobile.profileSummary.recap.notYet') : recapNumber(week.sends, format),
        accessibilityLabel: week.upcoming
          ? t('mobile.profileSummary.recap.weekUpcomingA11y', { date })
          : t('mobile.profileSummary.recap.weekA11y', { count: week.sends, date }),
      };
    }),
    busiest: busiestDay
      ? t('mobile.profileSummary.recap.busiestDay', {
          count: busiestDay.sends,
          date: weekdayDate(busiestDay.date, format.language),
        })
      : null,
  };
}

export function topClimbPageText(page: PageOf<'topClimb'>, climb: RecapClimbText, format: RecapFormat) {
  const { t } = format;
  return {
    eyebrow:
      page.recapKind === 'full'
        ? t('mobile.profileSummary.recap.topClimbMonth', { month: format.monthName(climb.date.slice(0, 7)) })
        : t('mobile.profileSummary.recap.topClimbSoFar'),
    name: climb.climbName ?? t('mobile.profileSummary.topSends.untitled'),
    grade: format.grade({ difficulty: climb.difficulty, boardType: climb.boardType }),
    meta: t('mobile.profileSummary.topSends.meta', { angle: climb.angle, date: format.shortDate(climb.date) }),
  };
}

/** The grade bars to draw: at most this many, the busiest ones, kept hardest first. */
export const RECAP_GRADE_ROWS_MAX = 7;

function busiestBars(bars: readonly GradeBar[]): GradeBar[] {
  if (bars.length <= RECAP_GRADE_ROWS_MAX) {
    return [...bars];
  }
  const kept = new Set([...bars].sort((left, right) => right.sends - left.sends).slice(0, RECAP_GRADE_ROWS_MAX));
  return bars.filter((bar) => kept.has(bar));
}

export function gradesPageText(page: PageOf<'grades'>, format: RecapFormat) {
  const { t } = format;
  const merged = mergeGradeRows(page.rows, (row) => format.grade(row) ?? '');
  const modal = modalGrades(merged);
  const [first, second] = modal?.rows ?? [];
  let headline = '';
  if (first && page.recapKind === 'full') {
    headline = second
      ? t('mobile.profileSummary.recap.gradesTwo', { first: first.label, second: second.label })
      : t('mobile.profileSummary.recap.gradesOne', { grade: first.label });
  } else if (first) {
    headline = second
      ? t('mobile.profileSummary.grades.headlineTwo', { first: first.label, second: second.label })
      : t('mobile.profileSummary.grades.headlineOne', { grade: first.label });
  }
  const hardest = format.grade(page.hardest);
  return {
    headline,
    bars: busiestBars(merged),
    flashes: page.flashes > 0 ? t('mobile.profileSummary.recap.flashes', { count: page.flashes }) : null,
    hardest: hardest ? t('mobile.profileSummary.recap.hardest', { grade: hardest }) : null,
  };
}

export function sharePageText(page: PageOf<'share'>, format: RecapFormat) {
  return {
    eyebrow: eyebrowOf(page.recapKind, page.month, format),
    ...sendsLead(page.sends, page.climbingDays, format),
    sessions: recapNumber(page.sessions, format),
    flashes: recapNumber(page.flashes, format),
    hardest: format.grade(page.hardest),
  };
}

/** One sentence per page for VoiceOver: the page's own words, in reading order. */
export function recapPageSummary(page: RecapPage, climb: RecapClimbText | null, format: RecapFormat): string {
  const sentences = (...parts: (string | null)[]) => parts.filter((part): part is string => !!part).join('. ');
  switch (page.kind) {
    case 'sends': {
      const text = sendsPageText(page, format);
      return sentences(text.eyebrow, `${text.number} ${text.noun}, ${text.caption}`);
    }
    case 'sessions': {
      const text = sessionsPageText(page, format);
      return sentences(text.headline, text.subline, text.gridSummary);
    }
    case 'weeks': {
      const text = weeksPageText(page, format);
      return sentences(text.eyebrow, ...text.weeks.map((week) => week.accessibilityLabel), text.busiest);
    }
    case 'topClimb': {
      const text = topClimbPageText(page, climb ?? page.climb, format);
      return sentences(text.eyebrow, text.name, text.grade, text.meta);
    }
    case 'grades': {
      const text = gradesPageText(page, format);
      return sentences(text.headline, text.flashes, text.hardest);
    }
    case 'share': {
      const text = sharePageText(page, format);
      const { t } = format;
      return sentences(
        text.eyebrow,
        `${text.number} ${text.noun}, ${text.caption}`,
        `${t('mobile.profileSummary.stats.sessions')} ${text.sessions}`,
        `${t('mobile.profileSummary.stats.flashes')} ${text.flashes}`,
        text.hardest ? `${t('mobile.profileSummary.stats.hardest')} ${text.hardest}` : null,
      );
    }
  }
}
