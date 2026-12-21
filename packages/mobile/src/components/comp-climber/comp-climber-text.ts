import type { TFunction } from 'i18next';
import type { CompLeadUp } from '../../lib/comps/comp-lead-up';
import type { CompEntrantName, CompViewerRow, CompViewerYouBlock } from '../../lib/comps/comp-viewer-types';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

// Words for the climber's comp screens (epic #8916, slice 7). Pure, so the
// views stay thin and the rules are testable.

type CompsT = TFunction<'comps'>;

const DAY_AND_TIME: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric' };
const DAY_AND_TIME_WITH_MINUTES: Intl.DateTimeFormatOptions = { ...DAY_AND_TIME, minute: '2-digit' };
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric' };
const TIME_WITH_MINUTES: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
const WEEKDAY_AND_TIME: Intl.DateTimeFormatOptions = { weekday: 'short', hour: 'numeric' };
const WEEKDAY_AND_TIME_WITH_MINUTES: Intl.DateTimeFormatOptions = { ...WEEKDAY_AND_TIME, minute: '2-digit' };
const BARE_NUMBER = /^\d+$/;

function parse(iso: string | null | undefined): Date | null {
  if (!iso) {
    return null;
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Minutes when the start isn't on the hour, and where the locale's hour alone
 * is a bare number: Spanish and Italian print 6 pm as "18", which reads as a
 * count, so they get "18:00". "6 PM", "18 Uhr" and "18 h" stay as they are.
 */
function wantsMinutes(date: Date, locale: string): boolean {
  return date.getMinutes() !== 0 || BARE_NUMBER.test(getCachedDateTimeFormat(locale, TIME).format(date).trim());
}

/** "Sat 12 Dec, 6 pm": minutes as {@link formatCompTime} has them. Phone's time zone. */
export function formatCompDay(iso: string | null | undefined, locale: string): string | null {
  const date = parse(iso);
  if (!date) {
    return null;
  }
  const options = wantsMinutes(date, locale) ? DAY_AND_TIME_WITH_MINUTES : DAY_AND_TIME;
  return getCachedDateTimeFormat(locale, options).format(date);
}

/** "6 PM", "6:30 PM", "18 Uhr" or "18:00". */
export function formatCompTime(iso: string | null | undefined, locale: string): string | null {
  const date = parse(iso);
  if (!date) {
    return null;
  }
  return getCachedDateTimeFormat(locale, wantsMinutes(date, locale) ? TIME_WITH_MINUTES : TIME).format(date);
}

/**
 * "Sat 6 PM": the capsule's day and time. The lead-up shows a week stage only
 * for a start 1 to 6 days ahead, so the weekday alone names the day.
 */
export function formatCompWeekday(iso: string | null | undefined, locale: string): string | null {
  const date = parse(iso);
  if (!date) {
    return null;
  }
  const options = wantsMinutes(date, locale) ? WEEKDAY_AND_TIME_WITH_MINUTES : WEEKDAY_AND_TIME;
  return getCachedDateTimeFormat(locale, options).format(date);
}

/** The capsule's line: "Comp Sat 6 PM", "Comp today 6 PM" or "Comp on now". */
export function compLeadUpLabel(leadUp: Pick<CompLeadUp, 'stage' | 'startsAt'>, t: CompsT, locale: string): string {
  switch (leadUp.stage) {
    case 'live':
      return t('climber.capsule.live');
    case 'today': {
      const time = formatCompTime(leadUp.startsAt, locale);
      return time ? t('climber.capsule.today', { time }) : t('climber.capsule.live');
    }
    case 'week':
      return t('climber.capsule.week', { when: formatCompWeekday(leadUp.startsAt, locale) ?? '' });
  }
}

/**
 * The same words on two short lines for a narrow title slot, with no comp
 * name: "Comp" over "Sat 6 PM", "Comp today" over "6:30 PM", "Comp" over
 * "on now". Each locale splits where its words fit.
 */
export function compLeadUpCompactLines(
  leadUp: Pick<CompLeadUp, 'stage' | 'startsAt'>,
  t: CompsT,
  locale: string,
): { title: string; when: string } {
  const live = () => ({ title: t('climber.capsule.compact.live.title'), when: t('climber.capsule.compact.live.when') });
  switch (leadUp.stage) {
    case 'live':
      return live();
    case 'today': {
      const time = formatCompTime(leadUp.startsAt, locale);
      if (!time) {
        return live();
      }
      return {
        title: t('climber.capsule.compact.today.title'),
        when: t('climber.capsule.compact.today.when', { time }),
      };
    }
    case 'week':
      return {
        title: t('climber.capsule.compact.week.title'),
        when: t('climber.capsule.compact.week.when', { when: formatCompWeekday(leadUp.startsAt, locale) ?? '' }),
      };
  }
}

/** The name as the server sent it, or "Climber {runningOrder}" when the climber kept theirs off screens. */
export function entrantLabel(name: CompEntrantName, t: CompsT): string {
  return name.screenName ?? t('climber.standIn', { order: name.runningOrder });
}

export function placeLabel(row: Pick<CompViewerRow, 'place' | 'sharedPlace'>, t: CompsT): string | null {
  if (row.place == null) {
    return null;
  }
  return row.sharedPlace ? t('climber.sharedPlace', { place: row.place }) : t('climber.place', { place: row.place });
}

export function placeA11y(row: Pick<CompViewerRow, 'place' | 'sharedPlace'>, t: CompsT): string | null {
  if (row.place == null) {
    return null;
  }
  return row.sharedPlace
    ? t('climber.sharedPlaceA11y', { place: row.place })
    : t('climber.placeA11y', { place: row.place });
}

/** "Reached V6", else "Reached climb 4", else nothing. */
export function reachedLabel(row: Pick<CompViewerRow, 'climbReached' | 'gradeReached'>, t: CompsT): string | null {
  if (row.gradeReached) {
    return t('climber.screen.reached', { grade: row.gradeReached });
  }
  return row.climbReached != null ? t('climber.screen.reachedClimb', { position: row.climbReached }) : null;
}

/** The "You" card's sentence. */
export function youLine(you: CompViewerYouBlock, t: CompsT): string {
  const { status } = you;
  switch (status.kind) {
    case 'registered':
      return t('climber.you.registered', { category: you.categoryName, division: you.divisionName });
    case 'division_waits':
      return t('climber.you.divisionWaits', { position: status.startClimb });
    case 'turns_before':
      return t('climber.you.turnsBefore', { count: status.count });
    case 'next':
      return t('climber.you.next');
    case 'on':
      return t('climber.you.on');
    case 'through':
      return t('climber.you.through');
    case 'break':
      return t('climber.you.break');
    case 'out':
      return status.gradeReached ? t('climber.you.out', { grade: status.gradeReached }) : t('climber.you.outNoGrade');
    case 'done':
      if (status.place == null) {
        return t('climber.you.doneNoPlace', { category: you.categoryName });
      }
      return t(status.sharedPlace ? 'climber.you.doneShared' : 'climber.you.done', {
        place: status.place,
        division: status.divisionName,
      });
    case 'no_show':
      return t('climber.you.noShow');
  }
}
