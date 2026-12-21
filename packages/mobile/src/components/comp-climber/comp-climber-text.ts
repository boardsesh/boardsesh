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

/** `options` in `timeZone`; undefined keeps the phone's own zone. */
function inZone(options: Intl.DateTimeFormatOptions, timeZone: string | undefined): Intl.DateTimeFormatOptions {
  return timeZone ? { ...options, timeZone } : options;
}

function minutesIn(date: Date, timeZone: string | undefined): number {
  return timeZone
    ? Number(getCachedDateTimeFormat('en-US', { minute: 'numeric', timeZone }).format(date))
    : date.getMinutes();
}

/**
 * Minutes when the start isn't on the hour, and where the locale's hour alone
 * is a bare number: Spanish and Italian print 6 pm as "18", which reads as a
 * count, so they get "18:00". "6 PM", "18 Uhr" and "18 h" stay as they are.
 */
function wantsMinutes(date: Date, locale: string, timeZone: string | undefined): boolean {
  return (
    minutesIn(date, timeZone) !== 0 ||
    BARE_NUMBER.test(getCachedDateTimeFormat(locale, inZone(TIME, timeZone)).format(date).trim())
  );
}

function format(
  iso: string | null | undefined,
  locale: string,
  timeZone: string | undefined,
  [onTheHour, withMinutes]: readonly [Intl.DateTimeFormatOptions, Intl.DateTimeFormatOptions],
): string | null {
  const date = parse(iso);
  if (!date) {
    return null;
  }
  const options = wantsMinutes(date, locale, timeZone) ? withMinutes : onTheHour;
  return getCachedDateTimeFormat(locale, inZone(options, timeZone)).format(date);
}

/**
 * "Sat 12 Dec, 6 pm": minutes as {@link formatCompTime} has them. The phone's
 * time zone unless `timeZone` names one (see `useCompTimeZone`).
 */
export function formatCompDay(iso: string | null | undefined, locale: string, timeZone?: string): string | null {
  return format(iso, locale, timeZone, [DAY_AND_TIME, DAY_AND_TIME_WITH_MINUTES]);
}

/** "6 PM", "6:30 PM", "18 Uhr" or "18:00". */
export function formatCompTime(iso: string | null | undefined, locale: string, timeZone?: string): string | null {
  return format(iso, locale, timeZone, [TIME, TIME_WITH_MINUTES]);
}

/**
 * "Sat 6 PM": the capsule's day and time. The lead-up shows a week stage only
 * for a start 1 to 6 days ahead, so the weekday alone names the day.
 */
export function formatCompWeekday(iso: string | null | undefined, locale: string, timeZone?: string): string | null {
  return format(iso, locale, timeZone, [WEEKDAY_AND_TIME, WEEKDAY_AND_TIME_WITH_MINUTES]);
}

/** The capsule's line: "Comp Sat 6 PM", "Comp today 6 PM" or "Comp on now". */
export function compLeadUpLabel(
  leadUp: Pick<CompLeadUp, 'stage' | 'startsAt'>,
  t: CompsT,
  locale: string,
  timeZone?: string,
): string {
  switch (leadUp.stage) {
    case 'live':
      return t('climber.capsule.live');
    case 'today': {
      const time = formatCompTime(leadUp.startsAt, locale, timeZone);
      return time ? t('climber.capsule.today', { time }) : t('climber.capsule.live');
    }
    case 'week':
      return t('climber.capsule.week', { when: formatCompWeekday(leadUp.startsAt, locale, timeZone) ?? '' });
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
  timeZone?: string,
): { title: string; when: string } {
  const live = () => ({ title: t('climber.capsule.compact.live.title'), when: t('climber.capsule.compact.live.when') });
  switch (leadUp.stage) {
    case 'live':
      return live();
    case 'today': {
      const time = formatCompTime(leadUp.startsAt, locale, timeZone);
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
        when: t('climber.capsule.compact.week.when', {
          when: formatCompWeekday(leadUp.startsAt, locale, timeZone) ?? '',
        }),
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

/**
 * A place as the locale says it in a sentence: "3rd" in English, "3e" in
 * French, a bare "3" where the sentence already reads "Platz 3". The plural
 * rules pick the form (i18next's ordinal plurals, CLDR's ordinal categories),
 * so "21st" and "11th" come out right; Italian's "many" has a form too.
 */
export function ordinalPlace(place: number, t: CompsT): string {
  // The orphan check counts `_one`/`_other` plurals but not ordinal ones:
  // i18n-keep comps.climber.you.place_ordinal_one
  // i18n-keep comps.climber.you.place_ordinal_two
  // i18n-keep comps.climber.you.place_ordinal_few
  // i18n-keep comps.climber.you.place_ordinal_many
  // i18n-keep comps.climber.you.place_ordinal_other
  return t('climber.you.place', { count: place, ordinal: true });
}

/** "Reached V6", else "Reached climb 4", else nothing. */
export function reachedLabel(row: Pick<CompViewerRow, 'climbReached' | 'gradeReached'>, t: CompsT): string | null {
  if (row.gradeReached) {
    return t('climber.screen.reached', { grade: row.gradeReached });
  }
  return row.climbReached != null ? t('climber.screen.reachedClimb', { position: row.climbReached }) : null;
}

/** Stands in for the grade while the sentence is split around it. */
const GRADE_SLOT = '\uE000';

export type ReachedParts = { before: string; grade: string | null; after: string };

/**
 * "Reached V6" in pieces, for a podium place too narrow for the line: the
 * words wrap or shrink, and the grade, on a line of its own if need be, is
 * never cut. Each locale puts the grade where its sentence has it. "Reached
 * climb 4" has no grade and comes whole in `before`.
 */
export function reachedParts(
  row: Pick<CompViewerRow, 'climbReached' | 'gradeReached'>,
  t: CompsT,
): ReachedParts | null {
  if (row.gradeReached) {
    const [before = '', after = ''] = t('climber.screen.reached', { grade: GRADE_SLOT }).split(GRADE_SLOT);
    return { before: before.trim(), grade: row.gradeReached, after: after.trim() };
  }
  const whole = reachedLabel(row, t);
  return whole ? { before: whole, grade: null, after: '' } : null;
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
        place: ordinalPlace(status.place, t),
        division: status.divisionName,
      });
    case 'no_show':
      return t('climber.you.noShow');
  }
}
