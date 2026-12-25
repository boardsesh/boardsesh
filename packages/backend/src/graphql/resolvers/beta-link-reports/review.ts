import { and, asc, count, eq, gt, inArray, isNull, min, not, or, sql } from 'drizzle-orm';
import { linkNotTakenOff } from '@boardsesh/db/queries';
import {
  betaLinkReports as reports,
  boardBetaLinks as links,
  boardClimbs,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import { betaLinkIdentity, normalizeBetaVideoUrl, type ConnectionContext } from '@boardsesh/shared-schema';
import type { BetaLinkReport, BetaLinkReviewPage, ClimbVideoClimber } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isOurS3Url, normalizeBetaThumbnailUrl } from '../../../lib/beta-link-thumbnails';
import { accountFields, describeClimber } from '../climb-videos/list';
import { ReportIdSchema } from '../climber-reports/input';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { requireAdmin } from '../social/roles';

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_REPORTS_SHOWN = 50;

type OnClimb = { boardType: string; climbUuid: string };
type Reported = OnClimb & { videoIdentity: string };
const isSameClimb = (one: OnClimb, other: OnClimb) =>
  one.boardType === other.boardType && one.climbUuid === other.climbUuid;

/**
 * The reports of these videos, so many for each climb: the ones that wait, oldest first,
 * and then the newest answered. Whatever is left out is then newer than what an admin saw.
 */
async function readReports(page: Reported[]) {
  const ranked = db
    .select({
      id: reports.id,
      place: sql<number>`row_number() OVER (
        PARTITION BY ${reports.videoIdentity}, ${reports.boardType}, ${reports.climbUuid}
        ORDER BY CASE WHEN ${reports.resolvedAt} IS NULL THEN ${reports.id} END, ${reports.id} DESC)`.as('place'),
    })
    .from(reports)
    .where(
      inArray(
        reports.videoIdentity,
        page.map(({ videoIdentity }) => videoIdentity),
      ),
    )
    .as('ranked');
  return db
    .select({ report: reports, reporter: accountFields })
    .from(ranked)
    .innerJoin(reports, eq(reports.id, ranked.id))
    .leftJoin(users, eq(users.id, reports.reporterId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(sql`${ranked.place} <= ${MAX_REPORTS_SHOWN}`)
    .orderBy(asc(ranked.place));
}

/**
 * Every link on these climbs. No rule about who may see what applies: an admin has to see
 * what was reported, also on a private wall or by somebody who blocks them.
 */
function readLinks(page: OnClimb[]) {
  return db
    .select({
      boardType: links.boardType,
      climbUuid: links.climbUuid,
      link: links.link,
      thumbnail: links.thumbnail,
      postedBy: links.foreignUsername,
      addedBy: accountFields,
      isOff: sql<boolean>`${not(linkNotTakenOff(links))}`,
    })
    .from(links)
    .leftJoin(users, eq(users.id, links.createdByUserId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(or(...page.map((on) => and(eq(links.boardType, on.boardType), eq(links.climbUuid, on.climbUuid)))));
}

type ReportRow = Awaited<ReturnType<typeof readReports>>[number];

const describeAccount = (account: ReportRow['reporter'] | undefined): ClimbVideoClimber | null =>
  account?.id ? describeClimber({ ...account, id: account.id }) : null;

const describeReport = ({ report, reporter }: ReportRow): BetaLinkReport => ({
  id: String(report.id),
  reason: report.reason,
  note: report.note,
  reporter: describeAccount(reporter),
  createdAt: report.createdAt.toISOString(),
  outcome: report.outcome,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
});

export const betaLinkReviewQueries = {
  betaLinkReports: async (
    _: unknown,
    { limit, cursor }: { limit?: number | null; cursor?: string | null },
    ctx: ConnectionContext,
  ): Promise<BetaLinkReviewPage> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'beta-link-reports');
    const size = Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const after = cursor ? validateInput(ReportIdSchema, cursor, 'cursor') : 0;
    const waiting = db
      .select({
        videoIdentity: reports.videoIdentity,
        boardType: reports.boardType,
        climbUuid: reports.climbUuid,
        // Opens the video when it isn't on the climb any more.
        reportedLink: min(reports.link).as('reported_link'),
        oldest: min(reports.id).as('oldest'),
        since: min(reports.createdAt).as('since'),
        total: count().as('total'),
      })
      .from(reports)
      .where(isNull(reports.resolvedAt))
      .groupBy(reports.videoIdentity, reports.boardType, reports.climbUuid)
      .as('waiting');
    const rows = await db
      .select({
        videoIdentity: waiting.videoIdentity,
        boardType: waiting.boardType,
        climbUuid: waiting.climbUuid,
        climbName: boardClimbs.name,
        reportedLink: waiting.reportedLink,
        oldest: waiting.oldest,
        since: waiting.since,
        total: waiting.total,
      })
      .from(waiting)
      .leftJoin(boardClimbs, and(eq(boardClimbs.uuid, waiting.climbUuid), eq(boardClimbs.boardType, waiting.boardType)))
      .where(gt(waiting.oldest, after))
      .orderBy(asc(waiting.oldest))
      .limit(size + 1);
    const [{ total: totalCount }] = await db.select({ total: count() }).from(waiting);
    const page = rows.slice(0, size);
    if (page.length === 0) {
      return { items: [], nextCursor: null, totalCount };
    }
    const reportRows = await readReports(page);
    const linkRows = await readLinks(page);

    const items = page.map((item) => {
      const { boardType, climbUuid, videoIdentity } = item;
      const own = reportRows.filter(
        ({ report }) => report.videoIdentity === videoIdentity && isSameClimb(report, item),
      );
      // An answer is only for what is in here. When another admin answers between the
      // queries nothing in here waits, and nothing up to the oldest does either.
      const lastWaiting = own.filter(({ report }) => !report.resolvedAt).at(-1);
      // The same video can be on a climb twice, from a sync and from a climber.
      const spellings = linkRows.filter(
        (row) => isSameClimb(row, item) && betaLinkIdentity(row.link) === videoIdentity,
      );
      const onClimb = spellings.find(({ addedBy }) => addedBy.id) ?? spellings.at(0);
      const thumbnail = onClimb?.thumbnail ?? null;
      return {
        id: String(item.oldest),
        boardType,
        climbUuid,
        climbName: item.climbName,
        link: normalizeBetaVideoUrl(onClimb?.link ?? item.reportedLink!),
        // As on the climb: only pictures of our own, because other addresses stop working.
        thumbnail: isOurS3Url(thumbnail) ? normalizeBetaThumbnailUrl(thumbnail) : null,
        postedBy: onClimb?.postedBy ?? null,
        addedBy: describeAccount(onClimb?.addedBy),
        isOnClimb: onClimb !== undefined && !onClimb.isOff,
        reports: own.map(describeReport),
        waitingReports: item.total,
        waitingSince: item.since!.toISOString(),
        upTo: String(lastWaiting?.report.id ?? item.oldest),
      };
    });
    return { items, nextCursor: rows.length > size ? String(page.at(-1)!.oldest) : null, totalCount };
  },
};
