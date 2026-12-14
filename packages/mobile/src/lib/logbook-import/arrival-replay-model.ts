// The arrival replay's pages, from the server's `LogbookArrival`: which pages
// there are, in what order, and what each one says. The views only draw this.
import type { ArrivalClimb, LogbookArrival } from '@boardsesh/graphql/operations';
import type { GradeDisplayFormat } from '@boardsesh/play-view';
import { arrivalGrade, buildPyramid, pyramidPeak, type ArrivalGrade, type PyramidBar } from './arrival-grades';

/** A climb is a go-to once it was sent this many times (the server sends none below it). */
export const GO_TO_MIN_SENDS = 3;

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export type ArrivalCountPage = {
  kind: 'count';
  /** Sends, or ticks for a logbook of attempts only. */
  count: number;
  unit: 'sends' | 'ticks';
  /** ISO date of the oldest imported tick, or null when the server has none. */
  since: string | null;
  /** Whole years from `since` to now; 0 under a year. */
  years: number;
  /** The still frost behind the number: the hardest send's lights. */
  frostClimb: ArrivalClimb | null;
};

export type ArrivalHardestPage = { kind: 'hardest'; climb: ArrivalClimb; grade: ArrivalGrade | null };

export type ArrivalPyramidPage = {
  kind: 'pyramid';
  bars: PyramidBar[];
  /** Sends the bars hold (ungraded sends are not on the pyramid). */
  total: number;
  /** One or two grade labels for "Most of your sends sit at …". */
  peak: string[];
};

export type ArrivalGoToPage = {
  kind: 'goTo';
  climb: ArrivalClimb;
  grade: ArrivalGrade | null;
  sendCount: number;
};

/** The last page when no climb was sent three times: the flashes. */
export type ArrivalFlashesPage = { kind: 'flashes'; count: number; sendCount: number };

export type ArrivalReplayPage =
  | ArrivalCountPage
  | ArrivalHardestPage
  | ArrivalPyramidPage
  | ArrivalGoToPage
  | ArrivalFlashesPage;

export type ArrivalReplayInput = {
  arrival: LogbookArrival;
  /** The board name the grades are read on (`kilter`, `moonboard`, …). */
  boardName: string;
  gradeFormat: GradeDisplayFormat;
  nowMs: number;
};

/** The Home card's headline number: sends, or ticks for a logbook of attempts only. */
export function arrivalHeadline(arrival: Pick<LogbookArrival, 'sendCount' | 'tickCount'>): {
  count: number;
  unit: 'sends' | 'ticks';
} {
  return arrival.sendCount > 0
    ? { count: arrival.sendCount, unit: 'sends' }
    : { count: arrival.tickCount, unit: 'ticks' };
}

function wholeYearsSince(iso: string | null | undefined, nowMs: number): number {
  const sinceMs = Date.parse(iso ?? '');
  if (!Number.isFinite(sinceMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - sinceMs) / YEAR_MS));
}

function lastPage(arrival: LogbookArrival, input: ArrivalReplayInput): ArrivalGoToPage | ArrivalFlashesPage | null {
  const goToSends = arrival.goToSendCount ?? 0;
  if (arrival.goToClimb && goToSends >= GO_TO_MIN_SENDS) {
    return {
      kind: 'goTo',
      climb: arrival.goToClimb,
      grade: arrivalGrade(arrival.goToClimb.difficulty, input.boardName, input.gradeFormat),
      sendCount: goToSends,
    };
  }
  if (arrival.flashCount > 0) {
    return { kind: 'flashes', count: arrival.flashCount, sendCount: arrival.sendCount };
  }
  return null;
}

/**
 * The pages, in order: the count (always), the hardest send (when there is a
 * graded one), the pyramid (when any send is graded), then the go-to climb, or
 * the flashes when no climb was sent three times. A page with nothing to say
 * is left out, so a small logbook gets a shorter replay, never an empty page.
 */
export function buildArrivalReplay(input: ArrivalReplayInput): ArrivalReplayPage[] {
  const { arrival, boardName, gradeFormat, nowMs } = input;
  const pages: ArrivalReplayPage[] = [
    {
      kind: 'count',
      ...arrivalHeadline(arrival),
      since: arrival.firstClimbedAt ?? null,
      years: wholeYearsSince(arrival.firstClimbedAt, nowMs),
      frostClimb: arrival.hardestSend ?? arrival.goToClimb ?? null,
    },
  ];
  if (arrival.hardestSend) {
    pages.push({
      kind: 'hardest',
      climb: arrival.hardestSend,
      grade: arrivalGrade(arrival.hardestSend.difficulty, boardName, gradeFormat),
    });
  }
  const bars = buildPyramid(arrival.gradeCounts, boardName, gradeFormat);
  if (bars.length > 0) {
    pages.push({
      kind: 'pyramid',
      bars,
      total: bars.reduce((sum, bar) => sum + bar.count, 0),
      peak: pyramidPeak(bars),
    });
  }
  const last = lastPage(arrival, input);
  if (last) {
    pages.push(last);
  }
  return pages;
}
