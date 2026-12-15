import { boardLayoutName, setupAngleLabel } from '@boardsesh/board-config';
import {
  buildYearBoardRing,
  YEAR_BOARD_RING_RUNNERS_UP,
  type YearBoardRingSegment,
  type YearRecapPage,
} from '@boardsesh/profile-stats';
import { getCachedNumberFormat } from '../../../lib/intl-formatter-cache';
import { splitEmphasis, type HeadlineRun } from '../hero-headline';
import { recapNumber, type RecapFormat } from './recap-page-text';

// Every word the year's top-board page shows, built once so its VoiceOver sentence reads what the
// page draws. The board is named the way the rest of the app names it ("Kilter Original"), brand
// names untranslated; a spray wall is "Spraywall" and never its own name or id. The page states
// where the climber climbed, as a fact: never a ranking of boards, never a grade.

type TopBoardPage = Extract<YearRecapPage, { kind: 'yearTopBoard' }>;

/** One legend row, which is also one segment of the ring: same order, same key. */
export type TopBoardLegendRow = {
  key: string;
  rank: number;
  kind: YearBoardRingSegment['kind'];
  name: string;
  /** "131 · 75%": the sends, then the share. */
  value: string;
  accessibilityLabel: string;
};

function percentText(percent: number, format: RecapFormat): string {
  return getCachedNumberFormat(format.language, { style: 'percent', maximumFractionDigits: 0 }).format(percent / 100);
}

/** "Kilter Original", "Tension Mirror"; "Spraywall" for every spray wall. */
function boardName(boardType: string, layoutId: number | null, { t }: RecapFormat): string {
  return boardType === 'spray'
    ? t('mobile.profileSummary.yearRecap.topBoardSpraywall')
    : boardLayoutName(boardType, layoutId);
}

function headlineOf(page: TopBoardPage, name: string, format: RecapFormat): string {
  const { t } = format;
  const values = { year: page.year, board: `<strong>${name}</strong>` };
  const only = page.board.others.length === 0;
  if (page.board.boardType === 'spray') {
    return only
      ? t('mobile.profileSummary.yearRecap.topBoardHeadlineSprayOnly', values)
      : t('mobile.profileSummary.yearRecap.topBoardHeadlineSpray', values);
  }
  return only
    ? t('mobile.profileSummary.yearRecap.topBoardHeadlineOnly', values)
    : t('mobile.profileSummary.yearRecap.topBoardHeadline', values);
}

function angleOf(page: TopBoardPage, { t }: RecapFormat): string | null {
  const { angle, everySendAtAngle } = page.board;
  if (angle === null) {
    return null;
  }
  const values = { angle: setupAngleLabel(angle) };
  return everySendAtAngle
    ? t('mobile.profileSummary.yearRecap.topBoardAngleAll', values)
    : t('mobile.profileSummary.yearRecap.topBoardAngleMostly', values);
}

function legendRow(segment: YearBoardRingSegment, format: RecapFormat): TopBoardLegendRow {
  const { t } = format;
  const name =
    segment.kind === 'other' || segment.boardType === null
      ? t('mobile.profileSummary.yearRecap.topBoardOthers', { count: segment.boards })
      : boardName(segment.boardType, segment.layoutId, format);
  const percent = percentText(segment.percent, format);
  return {
    key: segment.key,
    rank: segment.rank,
    kind: segment.kind,
    name,
    value: `${recapNumber(segment.sends, format)} · ${percent}`,
    accessibilityLabel: t('mobile.profileSummary.yearRecap.topBoardRowA11y', {
      board: name,
      sends: format.count('sends', segment.sends),
      percent,
    }),
  };
}

/**
 * The page's words and its ring. `runnersUp` is how many boards after the top one keep a segment
 * and a legend row of their own; the page passes fewer when the room runs short, and the rest fold
 * into "Other", so the ring and the legend stay one list.
 */
export function yearTopBoardPageText(
  page: TopBoardPage,
  format: RecapFormat,
  runnersUp: number = YEAR_BOARD_RING_RUNNERS_UP,
) {
  const { t } = format;
  const { board } = page;
  const name = boardName(board.boardType, board.layoutId, format);
  const runs: HeadlineRun[] = splitEmphasis(headlineOf(page, name, format));
  const only = board.others.length === 0;
  const ring = buildYearBoardRing(board, { runnersUp });
  return {
    runs,
    headline: runs.map((run) => run.text).join(''),
    /** True for a year on one board: one full ring, no legend, no "most". */
    only,
    share: only
      ? format.count('sends', board.sends)
      : t('mobile.profileSummary.yearRecap.topBoardShare', {
          count: page.sends,
          sends: recapNumber(board.sends, format),
          total: recapNumber(page.sends, format),
        }),
    days: t('mobile.profileSummary.recap.overDays', { count: board.climbingDays }),
    angle: angleOf(page, format),
    /** The top board's share, for the middle of the ring. */
    centre: percentText(ring[0]?.percent ?? 100, format),
    ring,
    legend: ring.map((segment) => legendRow(segment, format)),
  };
}

const sentences = (...parts: (string | null)[]) => parts.filter((part): part is string => !!part).join('. ');

/** The page in one VoiceOver sentence: the headline, its numbers, then each board and its share once. */
export function yearTopBoardPageSummary(page: TopBoardPage, format: RecapFormat): string {
  const text = yearTopBoardPageText(page, format);
  return sentences(
    text.headline,
    `${text.share} ${text.days}`,
    text.angle,
    ...(text.only ? [] : text.legend.map((row) => row.accessibilityLabel)),
  );
}
