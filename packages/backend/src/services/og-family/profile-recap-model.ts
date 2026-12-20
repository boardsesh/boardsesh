import { normalizeOgCardText } from '@boardsesh/board-render';
import { OG_FAMILY_MUTED, OG_FAMILY_WHITE, type OgFamilyCardContent } from '@boardsesh/board-render/og-family';
import {
  addDays,
  createLocalCalendar,
  filterByBoard,
  isoWeekStartOf,
  lastDateOfMonth,
  monthOfDate,
  prepareTicks,
  resolveTimeZone,
  shiftMonth,
  type ProfileGradeRef,
  type ProfileSummary,
  type ProfileTickFact,
  type RecapKind,
} from '@boardsesh/profile-stats';
import type { ProfileFactsWindow } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import type { CardAvatar } from './load-avatar';
import { MAX_DRAWN_NAME_CODEPOINTS, PROFILE_FALLBACK_NAME, cardAvatarFor, resolveCardGrade } from './card-model';

// The monthly recap share card (`/og/profile-recap`, epic #8682). Volume and
// consistency lead: how many sends, over how many days, and which days. The
// grade is one number of three and never the headline, and nothing on the card
// names a climb.

/** Velvet Send's dark fill violet (`brandColorsDark.primaryFill`): a fill, never text on the ground. */
export const RECAP_VIOLET_FILL = '#7855FF';
/** Velvet Send's dark tint (`brandColorsDark.tint`): the violet that reads as text and rings. */
export const RECAP_VIOLET_TINT = '#9784FF';

/** No board app this card could describe kept a logbook before this. */
export const RECAP_EARLIEST_MONTH = '2000-01';

const IDENTITY_PT = 30;
const MONTH_PT = 24;
const HERO_MAX_PT = 80;
/** Fits `over 31 days so far` across the column's 586 px. */
const DAYS_PT = 36;

/** What the card draws. Every number comes from `buildProfileSummary`; only the day list is read beside it. */
export type ProfileRecapCardData = {
  /** `YYYY-MM`. */
  month: string;
  /** `full` from `RECAP_MIN_SENDS` sends in the month; under it a short month (`soFar`), worded gently while it runs. */
  kind: RecapKind;
  sends: number;
  /** Local days with any tick in the month, attempts included (`hero.params.climbingDays`). */
  climbingDays: number;
  sessions: number;
  flashes: number;
  hardest: ProfileGradeRef | null;
  /** The month's local dates with any tick, ascending. As many as `climbingDays`. */
  climbedDates: readonly string[];
  /** Today's local date when the month is the current one, so later days draw as still to come. */
  today: string | null;
};

/**
 * The IANA name `Intl` resolves a zone to (`america/new_york` and
 * `America/New_York` are one zone), or `UTC` for a missing or unknown one: the
 * resolver's reading, in one spelling, so one zone is one cache entry.
 */
export function canonicalTimeZone(timeZone: string | null | undefined): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: resolveTimeZone(timeZone) }).resolvedOptions().timeZone;
}

/** Whether a month can hold a recap: not before any logbook, not after the current month in `timeZone`. */
export function isRecapMonthOpen(month: string, timeZone: string, now: number): boolean {
  const currentMonth = monthOfDate(createLocalCalendar(timeZone).dateOf(now));
  return month >= RECAP_EARLIEST_MONTH && month <= currentMonth;
}

/**
 * The `climbed_at` range that holds every local day from `firstDate` up to
 * `nextFirstDate` in any zone: two days either side (see `ProfileFactsWindow`).
 */
export function recapFactsWindowBetween(firstDate: string, nextFirstDate: string): ProfileFactsWindow {
  return { from: `${addDays(firstDate, -2)} 00:00:00`, to: `${addDays(nextFirstDate, 2)} 00:00:00` };
}

/** The `climbed_at` range that holds every tick which can land in `month` in any zone. */
export function recapFactsWindow(month: string): ProfileFactsWindow {
  return recapFactsWindowBetween(`${month}-01`, `${shiftMonth(month, 1)}-01`);
}

/**
 * The card's data, or null when the month has no visible send on the chosen
 * board: the summary then fell back to all time or reads as empty, and the
 * route answers its one 404.
 */
export function recapCardDataOf(
  summary: ProfileSummary,
  facts: readonly ProfileTickFact[],
  now: number,
): ProfileRecapCardData | null {
  const { scope, hero, totals, recap } = summary;
  if (scope.period !== 'month' || scope.month === null || totals.sends === 0 || !recap) {
    return null;
  }
  const month = scope.month;
  // The same calendar, preparation and board filter `buildProfileSummary` ran,
  // so these dates are the days it counted in `climbingDays`.
  const calendar = createLocalCalendar(scope.timeZone);
  const monthTicks = filterByBoard(prepareTicks(facts, calendar), scope.boardType, scope.layoutId).filter(
    (tick) => tick.month === month,
  );
  const today = calendar.dateOf(now);
  return {
    month,
    kind: recap.kind,
    sends: hero.params.sends,
    climbingDays: hero.params.climbingDays,
    sessions: totals.sessions,
    flashes: totals.flashes,
    hardest: totals.hardest,
    climbedDates: [...new Set(monthTicks.map((tick) => tick.date))].sort(),
    today: monthOfDate(today) === month ? today : null,
  };
}

/** `December 2026`. English only, like every family card. */
export function recapMonthLabel(month: string): string {
  return new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/**
 * The headline sentence in two lines: `14 sends` over `over 5 days`. A short
 * month (under `RECAP_MIN_SENDS`, kind `soFar`) that is still running in the
 * climber's zone ends `so far`: a few sends read as a start, not a total. A
 * finished month never says `so far`, however few its sends: nothing more is
 * coming.
 */
export function recapHeroLines(
  data: Pick<ProfileRecapCardData, 'kind' | 'sends' | 'climbingDays' | 'today'>,
): [string, string] {
  const sends = plural(data.sends, 'send', 'sends');
  const days = data.climbingDays === 1 ? 'on 1 day' : `over ${plural(data.climbingDays, 'day', 'days')}`;
  return [sends, recapSaysSoFar(data) ? `${days} so far` : days];
}

/** Whether the headline ends `so far`: a short month that is still running in the climber's zone. */
export function recapSaysSoFar(data: Pick<ProfileRecapCardData, 'kind' | 'today'>): boolean {
  return data.kind === 'soFar' && data.today !== null;
}

/** The hardest send's grade as the family prints one (`7b/V8`), or null when nothing sent was graded. */
export function recapHardestGrade(hardest: ProfileGradeRef | null): { label: string; color: string } | null {
  return hardest ? resolveCardGrade(hardest.boardType, hardest.difficulty) : null;
}

/** One day of the month grid. */
export type RecapCalendarCell = {
  /** Day of the month, 1-31. */
  day: number;
  /** Column, Monday first: ISO weeks, as the Profile's weekly series. */
  column: number;
  row: number;
  state: 'climbed' | 'rest' | 'ahead';
};

/** The month as a Monday-first grid, five or six rows. */
export function recapCalendarCells(data: Pick<ProfileRecapCardData, 'month' | 'climbedDates' | 'today'>): {
  cells: RecapCalendarCell[];
  rows: number;
} {
  const first = `${data.month}-01`;
  const last = lastDateOfMonth(data.month);
  let leading = 0;
  for (let date = isoWeekStartOf(first); date !== first; date = addDays(date, 1)) {
    leading += 1;
  }
  const climbed = new Set(data.climbedDates);
  const cells: RecapCalendarCell[] = [];
  for (let date = first, index = leading; date <= last; date = addDays(date, 1), index += 1) {
    let state: RecapCalendarCell['state'] = 'rest';
    if (climbed.has(date)) {
      state = 'climbed';
    } else if (data.today !== null && date > data.today) {
      state = 'ahead';
    }
    cells.push({ day: Number(date.slice(8, 10)), column: index % 7, row: Math.floor(index / 7), state });
  }
  return { cells, rows: Math.floor((leading + cells.length - 1) / 7) + 1 };
}

/**
 * The text column: who, which month, and the headline sentence. The calendar
 * and the three numbers are the art panel beside it (`profile-recap-panel.ts`).
 */
export function buildProfileRecapCardContent(params: {
  displayName: string | null | undefined;
  avatar: CardAvatar | null;
  data: ProfileRecapCardData;
  fontFamily: string;
}): OgFamilyCardContent {
  const { data, ...rest } = params;
  return recapCardColumn({ ...rest, eyebrow: recapMonthLabel(data.month), lines: recapHeroLines(data) });
}

/**
 * A recap card's text column, month or year: the climber, the span, the sends
 * as the hero and the days under them.
 */
export function recapCardColumn(params: {
  displayName: string | null | undefined;
  avatar: CardAvatar | null;
  eyebrow: string;
  lines: [string, string];
  fontFamily: string;
}): OgFamilyCardContent {
  const { displayName, avatar, eyebrow, fontFamily } = params;
  const named = normalizeOgCardText(displayName ?? '', MAX_DRAWN_NAME_CODEPOINTS);
  const name = named || PROFILE_FALLBACK_NAME;
  const [sendsLine, daysLine] = params.lines;
  return {
    slot: 'full',
    fontFamily,
    identity: {
      name,
      avatar: named ? cardAvatarFor(name, avatar, RECAP_VIOLET_TINT) : null,
      sizePt: IDENTITY_PT,
    },
    eyebrow: {
      runs: [{ text: eyebrow, color: OG_FAMILY_MUTED }],
      sizePt: MONTH_PT,
      weight: 600,
      gapBelow: 12,
    },
    // The count is the hero, one line that shrinks rather than wraps: inside the
    // search crop a wrapping sentence broke as "over 5 / days". The days follow
    // as the first row, which may use the whole column.
    hero: { runs: [{ text: sendsLine, color: OG_FAMILY_WHITE }], maxPt: HERO_MAX_PT, wrap: false, tight: true },
    rows: [{ runs: [{ text: daysLine, color: OG_FAMILY_WHITE }], sizePt: DAYS_PT, weight: 700 }],
  };
}
