// Fake data for Home's notice stories, on 13 December 2026: a year with 174 sends over 52 days,
// a Kilter logbook copying, the support card, and a This week card. Never sent to a server.
import { buildWeekSummary, type WeekSummary } from '@boardsesh/profile-stats';
import dayjs from 'dayjs';
import type { HomeSupportNotice } from '../../components/home/HomeSupportCard';
import type { HomeYearRecapNotice } from '../../components/home/use-home-year-recap-notice';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { HIDDEN_NOTICE, type HomeNoticeDecision } from '../../lib/home-notices';
import type { HomeLogbookCardState } from '../../lib/logbook-import/logbook-import-state';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';

const noop = () => {};
const MINUTE_MS = 60 * 1000;

export const STORY_NO_NOTICE = HIDDEN_NOTICE;

export const STORY_YEAR_RECAP_NOTICE: HomeNoticeDecision<HomeYearRecapNotice> = {
  status: 'show',
  notice: { year: 2026, sends: 174, climbingDays: 52, onPlay: noop, onClose: noop },
};

export const STORY_SUPPORT_NOTICE: HomeNoticeDecision<HomeSupportNotice> = {
  status: 'show',
  notice: { onClose: noop },
};

/** A Kilter logbook that started copying four minutes before `now`. */
export function storyImportNotice(now: number): HomeNoticeDecision<HomeLogbookCardState> {
  return {
    status: 'show',
    notice: {
      kind: 'copying',
      boardType: STORY_BOARD.boardType,
      startedAt: new Date(now - 4 * MINUTE_MS).toISOString(),
      stale: false,
    },
  };
}

function storyTick(day: string, difficulty: number, index: number): ActivityTick {
  const climb = STORY_CLIMBS[index % STORY_CLIMBS.length] ?? STORY_CLIMBS[0];
  return {
    climbedAt: dayjs(`${day}T18:00:00`).toISOString(),
    status: 'send',
    difficulty,
    boardType: STORY_BOARD.boardType,
    climbUuid: climb.uuid,
    angle: STORY_BOARD.angle,
    climbName: climb.name,
    layoutId: STORY_BOARD.layoutId,
    attemptCount: 2,
  };
}

/**
 * Three sessions this week and an older, harder send two weeks back: the card shows totals,
 * the hardest send and the day dots, with no record line and no run of weeks.
 */
export const STORY_WEEK_SUMMARY: WeekSummary<ActivityTick> = buildWeekSummary(
  [
    storyTick('2026-11-24', 24, 0),
    storyTick('2026-12-08', 20, 1),
    storyTick('2026-12-08', 21, 2),
    storyTick('2026-12-10', 22, 3),
    storyTick('2026-12-12', 20, 4),
    storyTick('2026-12-12', 21, 5),
  ],
  { today: dayjs('2026-12-13T12:00:00') },
);
