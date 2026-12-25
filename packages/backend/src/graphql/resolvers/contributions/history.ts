import { inArray } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { boardClimbs } from '@boardsesh/db/schema';
import type { ContributionClimbSummary, ContributionHistoryPage } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { showsReferrals, utcMonthStart } from '@boardsesh/contribution-points';
import {
  cursorMonthWindow,
  decodeHistoryCursor,
  encodeHistoryCursor,
  LIFETIME_MONTH_KEY,
  monthWindowOf,
} from './history-cursor';
import { newestVisibleMonth, readMonthGroups, type GroupRow } from './history-groups';
import { readLifetimeGroups } from './history-lifetime';
import { countedReferralSignups } from './referral-floor';

/**
 * The signed-in climber's points history (#8409; docs/product/contribution-points.md),
 * grouped in SQL by the history model's rules (history-groups.ts).
 *
 * The first page opens with the lifetime invite groups ("All time",
 * history-lifetime.ts), shown only from 5 counted signups. Then a page reads
 * one UTC month of periods at a time, newest first: the cursor's month (or the
 * month of the newest period after the lifetime groups), then each older month
 * that has rows, found by an index probe, until it holds one group more than
 * the page. So a page costs what its months hold, not the climber's whole
 * history. Invite rows never enter a month.
 */

const MAX_PAGE_SIZE = 50;

async function readGroups(viewerId: string, first: number, after: string | null | undefined): Promise<GroupRow[]> {
  const cursor = after ? decodeHistoryCursor(after) : null;
  if (after && !cursor) {
    throw new GraphQLError('Invalid contribution history cursor', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  const wanted = first + 1;
  const groups: GroupRow[] = [];
  const inLifetime = !cursor || cursor.monthKey === LIFETIME_MONTH_KEY;
  if (inLifetime && showsReferrals(await countedReferralSignups(viewerId))) {
    groups.push(...(await readLifetimeGroups(viewerId, cursor, wanted)));
    if (groups.length >= wanted) {
      return groups;
    }
  }
  const windowOfMonth = (month: string | null) => (month ? monthWindowOf(utcMonthStart(month)) : null);
  // A lifetime cursor sorts before every month, so it can stand as the month reads' `after` too.
  let window =
    cursor && !inLifetime ? cursorMonthWindow(cursor) : windowOfMonth(await newestVisibleMonth(viewerId, null));
  while (window) {
    groups.push(...(await readMonthGroups({ viewerId, window, after: cursor, limit: wanted - groups.length })));
    if (groups.length >= wanted) {
      break;
    }
    window = windowOfMonth(await newestVisibleMonth(viewerId, window.start));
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
