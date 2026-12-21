import type { BoardUpcomingComp } from '@boardsesh/graphql/operations/comp-climber';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';

// The lead-up to a comp on the climber's board (epic #8916, slice 7): the Climbs
// header capsule from 6 days before, then on comp day, then while it is on. No
// push and no timer: the capsule reads `boardUpcomingComp` when the list shows.

/** The capsule shows from this long before the start. The server sends nothing earlier. */
export const COMP_LEAD_UP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_PER_WEEK = 7;

/** A start that slipped stays "today" this long, the same 12 hours the board keeps showing the comp. */
export const COMP_SLIPPED_START_MS = 12 * 60 * 60 * 1000;

/**
 * - `week`: starts 1 to 6 days from today ("Comp Sat 6 PM"). The same weekday
 *   next week waits a day, so the weekday alone never reads as today.
 * - `today`: starts today, or its start passed and nobody started it yet
 *   ("Comp today 6 PM").
 * - `live`: a category has started ("Comp on now").
 *
 * Each stage is its own Hide: a climber who hides the capsule a week out sees
 * it again on the day, and once more when it starts, at most three times.
 */
export type CompLeadUpStage = 'week' | 'today' | 'live';

export type CompLeadUp = {
  compUuid: string;
  gymUuid: string;
  boardUuid: string;
  name: string;
  stage: CompLeadUpStage;
  /** ISO 8601, or null for a live comp with no start time. */
  startsAt: string | null;
};

/**
 * The day `epochMs` falls on in `timeZone` (the phone's own when undefined), as
 * `YYYY-MM-DD`. The API has no gym time zone yet, so the phone's is the one the
 * climber reads every other time in.
 */
export function calendarDayKey(epochMs: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(epochMs));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * Which lead-up the board's comp is in at `nowMs`, the server's clock where the
 * phone knows it (`serverNow()` from a comp snapshot), else the phone's. Null
 * when there is nothing to show: no comp, a cancelled or finished one, no start
 * time before it went live, 7 or more calendar days out, or a start that slipped by
 * more than 12 hours.
 */
export function resolveCompLeadUp(
  upcoming: BoardUpcomingComp | null,
  nowMs: number,
  timeZone?: string,
): CompLeadUp | null {
  if (upcoming === null) {
    return null;
  }
  if (upcoming.status === 'live') {
    return compLeadUpOf(upcoming, 'live');
  }
  if (upcoming.status !== 'scheduled' || !upcoming.startsAt) {
    return null;
  }
  const startMs = Date.parse(upcoming.startsAt);
  if (Number.isNaN(startMs)) {
    return null;
  }
  const untilStartMs = startMs - nowMs;
  if (untilStartMs > COMP_LEAD_UP_WINDOW_MS || untilStartMs < -COMP_SLIPPED_START_MS) {
    return null;
  }
  const daysAhead = calendarDaysBetween(nowMs, startMs, timeZone);
  // A start that slipped past midnight is yesterday's: "Comp today 11 pm" would be wrong.
  if (untilStartMs <= 0 && daysAhead !== 0) {
    return null;
  }
  if (untilStartMs <= 0 || daysAhead === 0) {
    return compLeadUpOf(upcoming, 'today');
  }
  // The capsule names the day by its weekday alone ("Comp Sat 6 PM"), so the
  // same weekday next week waits a day rather than read as today.
  if (daysAhead >= DAYS_PER_WEEK) {
    return null;
  }
  return compLeadUpOf(upcoming, 'week');
}

/** Whole calendar days from `fromMs`'s day to `toMs`'s day in `timeZone`. */
function calendarDaysBetween(fromMs: number, toMs: number, timeZone?: string): number {
  const dayStartUtc = (epochMs: number) => Date.parse(`${calendarDayKey(epochMs, timeZone)}T00:00:00Z`);
  return Math.round((dayStartUtc(toMs) - dayStartUtc(fromMs)) / DAY_MS);
}

/** The lead-up for a stage already worked out, so a caller can memoise on the stage alone. */
export function compLeadUpOf(upcoming: BoardUpcomingComp, stage: CompLeadUpStage): CompLeadUp {
  return {
    compUuid: upcoming.uuid,
    gymUuid: upcoming.gymUuid,
    boardUuid: upcoming.boardUuid,
    name: upcoming.name,
    startsAt: upcoming.startsAt ?? null,
    stage,
  };
}

/** The Hide's scope: one comp, one stage. */
export function compLeadUpDismissKey(leadUp: Pick<CompLeadUp, 'compUuid' | 'stage'>): string {
  return `${leadUp.compUuid}:${leadUp.stage}`;
}

/**
 * The gym page's lead-up card: the first comp in the page's order that the
 * climber doesn't staff and that is live or in its lead-up. Staff
 * (`canCreate`, or a role on the comp) get their setup rows instead.
 */
export function gymCompLeadUp(
  summaries: readonly CompSummary[],
  context: { gymUuid: string; canCreate: boolean; nowMs: number; timeZone?: string },
): { comp: CompSummary; leadUp: CompLeadUp } | null {
  if (context.canCreate) {
    return null;
  }
  for (const comp of summaries) {
    if (comp.viewerRole !== null && comp.viewerRole !== undefined) {
      continue;
    }
    const leadUp = resolveCompLeadUp(
      {
        uuid: comp.uuid,
        gymUuid: context.gymUuid,
        boardUuid: comp.boardUuid,
        name: comp.name,
        startsAt: comp.startsAt,
        status: comp.status,
        registrationUrl: null,
        categoryCount: comp.categoryCount,
      },
      context.nowMs,
      context.timeZone,
    );
    if (leadUp) {
      return { comp, leadUp };
    }
  }
  return null;
}
