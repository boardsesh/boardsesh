import { inArray } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { boardClimbs } from '@boardsesh/db/schema';
import type { ContributionClimbSummary, ContributionHistoryPage } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { showsReferrals, utcMonthStart } from '@boardsesh/contribution-points';
import { cursorMonthWindow, decodeHistoryCursor, encodeHistoryCursor, monthWindowOf } from './history-cursor';
import { newestVisibleMonth, readMonthGroups, type GroupRow } from './history-groups';
import { countedReferralSignups } from './referral-floor';

/**
 * The signed-in climber's points history (#8409; docs/product/contribution-points.md),
 * grouped in SQL by the history model's rules (history-groups.ts).
 *
 * A page reads one UTC month of periods at a time, newest first: the cursor's
 * month (or the month of the newest period on the first page), then each older
 * month that has rows, found by an index probe, until it holds one group more
 * than the page. So a page costs what its months hold, not the climber's whole
 * history. Referral groups are left out below the 5-signup display floor.
 */

const MAX_PAGE_SIZE = 50;

async function readGroups(viewerId: string, first: number, after: string | null | undefined): Promise<GroupRow[]> {
  const cursor = after ? decodeHistoryCursor(after) : null;
  if (after && !cursor) {
    throw new GraphQLError('Invalid contribution history cursor', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  const showReferrals = showsReferrals(await countedReferralSignups(viewerId));
  const wanted = first + 1;
  const windowOfMonth = (month: string | null) => (month ? monthWindowOf(utcMonthStart(month)) : null);
  let window = cursor
    ? cursorMonthWindow(cursor)
    : windowOfMonth(await newestVisibleMonth(viewerId, showReferrals, null));
  const groups: GroupRow[] = [];
  while (window) {
    groups.push(
      ...(await readMonthGroups({ viewerId, showReferrals, window, after: cursor, limit: wanted - groups.length })),
    );
    if (groups.length >= wanted) {
      break;
    }
    window = windowOfMonth(await newestVisibleMonth(viewerId, showReferrals, window.start));
  }
  return groups;
}

/** Name, holds and layout of the groups' climbs, already judged readable by the group query. */
async function readClimbSummaries(groups: readonly GroupRow[]): Promise<Map<string, ContributionClimbSummary>> {
  const climbUuids = [...new Set(groups.flatMap((group) => (group.climbUuid ? [group.climbUuid] : [])))];
  if (climbUuids.length === 0) {
    return new Map();
  }
  const climbs = await db
    .select({
      uuid: boardClimbs.uuid,
      boardType: boardClimbs.boardType,
      name: boardClimbs.name,
      frames: boardClimbs.frames,
      layoutId: boardClimbs.layoutId,
    })
    .from(boardClimbs)
    .where(inArray(boardClimbs.uuid, climbUuids));
  return new Map(climbs.map((climb) => [`${climb.boardType}:${climb.uuid}`, climb]));
}

export async function readContributionHistory(
  viewerId: string,
  requestedFirst: number | null | undefined,
  after: string | null | undefined,
): Promise<ContributionHistoryPage> {
  const first = Math.min(Math.max(Math.trunc(requestedFirst ?? 30), 1), MAX_PAGE_SIZE);
  const groups = await readGroups(viewerId, first, after);
  const page = groups.slice(0, first);
  const climbs = await readClimbSummaries(page);
  const last = page[page.length - 1];
  return {
    groups: page.map(({ climbBoardType, climbUuid, cursor: _groupCursor, ...group }) => ({
      ...group,
      climb: climbBoardType && climbUuid ? (climbs.get(`${climbBoardType}:${climbUuid}`) ?? null) : null,
    })),
    cursor: groups.length > first && last ? encodeHistoryCursor(last.cursor) : null,
    hasMore: groups.length > first,
  };
}
