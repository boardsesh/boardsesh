import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import {
  buildHeroSentence,
  WEEK_SERIES_WEEKS,
  type HeroSentence,
  type HeroSentenceKey,
  type ProfileGradeRef,
  type ProfilePerspective,
  type ProfileRecap,
  type ProfileSummary,
  type ProfileTopSend,
  type ProfileTotals,
  type ProfileYearRecapResult,
  type ResolvedProfileScope,
  type YearRecapTopBoard,
} from '@boardsesh/profile-stats';
import type { TopSendCardItem } from '../../components/profile/TopSendsShelf';

// The `profileSummary` response as the shapes the Profile views draw. The
// server builds it with the same `buildProfileSummary` the views were written
// against, so this only fills GraphQL's optional fields with the nulls the
// builder would have written and narrows the strings back to their unions.

type ResponseTopSend = ProfileSummaryData['topSends'][number];
type ResponseTotals = ProfileSummaryData['totals'];
type ResponseYearRecap = ProfileSummaryData['yearRecap'];
type ResponseRecap = ProfileSummaryData['recap'];
type ResponseGrade = { difficulty: number; boardType: string } | null | undefined;

const HERO_KEY = /^hero\.(self|other)\.(month|year|allTime|soFar)(Ungraded)?$|^hero\.(self|other)\.none$/;

function isHeroSentenceKey(key: string): key is HeroSentenceKey {
  return HERO_KEY.test(key);
}

function gradeOf(grade: ResponseGrade): ProfileGradeRef | null {
  return grade ? { difficulty: grade.difficulty, boardType: grade.boardType } : null;
}

function totalsOf(totals: ResponseTotals): ProfileTotals {
  return {
    ticks: totals.ticks,
    sends: totals.sends,
    flashes: totals.flashes,
    sessions: totals.sessions,
    climbingDays: totals.climbingDays,
    hardest: gradeOf(totals.hardest),
    // Null for anyone but the owner: it only steers the owner's import hint.
    hasImportedTicks: totals.hasImportedTicks === true,
  };
}

function topSendOf(send: ResponseTopSend): ProfileTopSend {
  return {
    boardType: send.boardType,
    layoutId: send.layoutId ?? null,
    climbUuid: send.climbUuid,
    climbName: send.climbName ?? null,
    angle: send.angle,
    isMirror: send.isMirror,
    difficulty: send.difficulty,
    status: send.status === 'flash' ? 'flash' : 'send',
    climbedAt: send.climbedAt,
    date: send.date,
  };
}

function gradeRowsOf(rows: ProfileSummaryData['gradePyramid']) {
  return rows.map(({ difficulty, boardType, sends, flashes }) => ({ difficulty, boardType, sends, flashes }));
}

/**
 * The month's recap, or null. A server from before short months told the month answered a month
 * under ten sends with the latest sends of all time, so its sessions reach outside the month. This
 * build names every recap after its month, so such an answer (a rolled-back server, or one kept
 * from it) reads as no recap rather than as all-time numbers under the month's name.
 */
function recapOf(recap: ResponseRecap | undefined): ProfileRecap | null {
  if (!recap || recap.sessions.some((session) => !session.date.startsWith(`${recap.month}-`))) {
    return null;
  }
  return {
    month: recap.month,
    kind: recap.kind,
    totals: totalsOf(recap.totals),
    grades: gradeRowsOf(recap.grades),
    topSend: recap.topSend ? topSendOf(recap.topSend) : null,
    sessions: recap.sessions.map((session) => ({
      key: session.key,
      date: session.date,
      startedAt: session.startedAt,
      ticks: session.ticks,
      tiles: session.tiles.map((tile) => ({
        difficulty: tile.difficulty ?? null,
        status: tile.status === 'flash' ? 'flash' : 'send',
        boardType: tile.boardType,
      })),
    })),
  };
}

type ResponseTopBoard = NonNullable<NonNullable<ResponseYearRecap>['recap']>['topBoard'];

/**
 * The year's top board, or null: also for a kept answer from a server before the field existed,
 * which then plays without the top-board page.
 */
function topBoardOf(board: ResponseTopBoard | undefined): YearRecapTopBoard | null {
  if (!board) {
    return null;
  }
  return {
    boardType: board.boardType,
    layoutId: board.layoutId ?? null,
    sends: board.sends,
    climbingDays: board.climbingDays,
    angle: board.angle ?? null,
    everySendAtAngle: board.everySendAtAngle,
    others: board.others.map((other) => ({
      boardType: other.boardType,
      layoutId: other.layoutId ?? null,
      sends: other.sends,
    })),
  };
}

/**
 * The year recap, or null. A kept answer from a build before the field existed has none at all,
 * and reads as no year recap rather than as a broken answer.
 */
function yearRecapOf(result: ResponseYearRecap | undefined): ProfileYearRecapResult | null {
  if (!result) {
    return null;
  }
  const { year, sends, recap } = result;
  if (result.status !== 'ready' || !recap) {
    return { status: 'belowThreshold', year, sends };
  }
  return {
    status: 'ready',
    year,
    sends,
    recap: {
      year: recap.year,
      totals: totalsOf(recap.totals),
      months: recap.months.map((entry) => ({
        month: entry.month,
        sends: entry.sends,
        climbingDays: entry.climbingDays,
      })),
      climbedDates: recap.climbedDates,
      busiestDay: recap.busiestDay ? { date: recap.busiestDay.date, sends: recap.busiestDay.sends } : null,
      boards: recap.boards.map((board) => ({ boardType: board.boardType, sends: board.sends })),
      topBoard: topBoardOf(recap.topBoard),
      topSends: recap.topSends.map(topSendOf),
      grades: gradeRowsOf(recap.grades),
    },
  };
}

function scopeOf(scope: ProfileSummaryData['scope']): ResolvedProfileScope {
  return {
    period: scope.period,
    month: scope.month ?? null,
    year: scope.year ?? null,
    requestedPeriod: scope.requestedPeriod,
    requestedMonth: scope.requestedMonth ?? null,
    requestedYear: scope.requestedYear ?? null,
    fellBackToAllTime: scope.fellBackToAllTime,
    boardType: scope.boardType ?? null,
    layoutId: scope.layoutId ?? null,
    availableMonths: scope.availableMonths,
    availableYears: scope.availableYears,
    timeZone: scope.timeZone,
  };
}

function heroOf(
  data: ProfileSummaryData,
  scope: ResolvedProfileScope,
  totals: ProfileTotals,
  perspective: ProfilePerspective,
): HeroSentence {
  const { key, params } = data.hero;
  // A key this build does not know (a newer server) is rebuilt from the same numbers.
  if (!isHeroSentenceKey(key) || !key.startsWith(`hero.${perspective}.`)) {
    return buildHeroSentence({ scope, totals, perspective });
  }
  return {
    key,
    params: {
      sends: params.sends,
      sessions: params.sessions,
      climbingDays: params.climbingDays,
      month: params.month ?? null,
      year: params.year ?? null,
      hardest: gradeOf(params.hardest),
    },
  };
}

export function toProfileSummary(data: ProfileSummaryData, perspective: ProfilePerspective): ProfileSummary {
  const scope = scopeOf(data.scope);
  const totals = totalsOf(data.totals);
  return {
    scope,
    hero: heroOf(data, scope, totals, perspective),
    totals,
    boards: data.boards.map((board) => ({
      boardType: board.boardType,
      layoutId: board.layoutId ?? null,
      sends: board.sends,
      ticks: board.ticks,
    })),
    angles: data.angles.map(({ angle, sends, ticks }) => ({ angle, sends, ticks })),
    gradePyramid: gradeRowsOf(data.gradePyramid),
    topSends: data.topSends.map(topSendOf),
    monthSeries: data.monthSeries.map((entry) => ({
      month: entry.month,
      sends: entry.sends,
      flashes: entry.flashes,
      ticks: entry.ticks,
      hardest: gradeOf(entry.hardest),
      climbingDays: entry.climbingDays,
    })),
    weekSeries: data.weekSeries.map(({ weekStart, sends, ticks, sessions, climbingDays }) => ({
      weekStart,
      sends,
      ticks,
      sessions,
      climbingDays,
    })),
    consistency: { activeWeeks: data.consistency.activeWeeks, totalWeeks: WEEK_SERIES_WEEKS },
    focusMonth: data.focusMonth ?? null,
    recap: recapOf(data.recap),
    yearRecap: yearRecapOf(data.yearRecap),
  };
}

/** One top send with what its board art needs. One the server could not join art for keeps a plain tile. */
function topSendCardOf(send: ResponseTopSend): TopSendCardItem {
  const board = send.renderBoard;
  const art = board && send.frames ? { frames: send.frames, board } : null;
  return {
    ...topSendOf(send),
    layoutId: art ? art.board.layoutId : null,
    frames: art?.frames ?? '',
    sizeId: art?.board.sizeId ?? 0,
    setIds: art ? art.board.setIds.join(',') : '',
  };
}

/** The shelf's cards with what their board art needs. */
export function toTopSendCards(data: ProfileSummaryData): TopSendCardItem[] {
  return data.topSends.map(topSendCardOf);
}

/** The recap's top climb as a card, for the recap story's art page. Null when the recap has none. */
export function toRecapTopSendCard(data: ProfileSummaryData): TopSendCardItem | null {
  const send = data.recap?.topSend;
  return send ? topSendCardOf(send) : null;
}

/** The year recap's top climbs as cards, for the year story's art page. Empty without a ready year recap. */
export function toYearRecapTopSendCards(data: ProfileSummaryData): TopSendCardItem[] {
  return data.yearRecap?.recap?.topSends.map(topSendCardOf) ?? [];
}

/**
 * Whether a kept answer can still be drawn by this build: every conversion the screen runs, on a
 * copy that a newer or older bundle wrote under the same record version (an OTA rollback or roll
 * forward). A blob this build cannot read is not an answer, and must never reach a render.
 */
export function isReadableProfileSummary(data: unknown): data is ProfileSummaryData {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  try {
    toProfileSummary(data as ProfileSummaryData, 'self');
    toTopSendCards(data as ProfileSummaryData);
    toRecapTopSendCard(data as ProfileSummaryData);
    toYearRecapTopSendCards(data as ProfileSummaryData);
    return true;
  } catch {
    return false;
  }
}

/** The owner-only "has anything been imported" fact: null for anyone else's profile, or a server that does not say. */
export function hasImportedTicksOf(data: ProfileSummaryData): boolean | null {
  return data.totals.hasImportedTicks ?? null;
}
