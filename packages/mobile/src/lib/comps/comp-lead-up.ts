import type { BoardUpcomingComp } from '@boardsesh/graphql/operations/comp-climber';

// The lead-up to a comp on the climber's board (epic #8916, slice 7): the Climbs
// header capsule from 7 days before, then on comp day, then while it is on. No
// push and no timer: the capsule reads `boardUpcomingComp` when the list shows.

/** The capsule shows from this long before the start. The server sends nothing earlier. */
export const COMP_LEAD_UP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A start that slipped stays "today" this long, the same 12 hours the board keeps showing the comp. */
export const COMP_SLIPPED_START_MS = 12 * 60 * 60 * 1000;

/**
 * - `week`: starts on a later day within 7 days ("Comp Sat 12 Dec, 6 pm").
 * - `today`: starts today, or its start passed and nobody started it yet
 *   ("Comp today from 6 pm").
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
 * time before it went live, more than 7 days out, or a start that slipped by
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
  const base = {
    compUuid: upcoming.uuid,
    gymUuid: upcoming.gymUuid,
    boardUuid: upcoming.boardUuid,
    name: upcoming.name,
    startsAt: upcoming.startsAt ?? null,
  };
  if (upcoming.status === 'live') {
    return { ...base, stage: 'live' };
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
  if (untilStartMs <= 0 || calendarDayKey(startMs, timeZone) === calendarDayKey(nowMs, timeZone)) {
    return { ...base, stage: 'today' };
  }
  return { ...base, stage: 'week' };
}

/** The Hide's scope: one comp, one stage. */
export function compLeadUpDismissKey(leadUp: Pick<CompLeadUp, 'compUuid' | 'stage'>): string {
  return `${leadUp.compUuid}:${leadUp.stage}`;
}
