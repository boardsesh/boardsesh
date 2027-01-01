import { and, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { betaLinkIdentitySql, linkNotTakenOff } from '@boardsesh/db/queries';
import {
  BETA_LINK_REPORT_REASONS,
  betaLinkRemovals as removals,
  betaLinkReports as reports,
  boardBetaLinks as links,
  type BetaLinkReportReasonValue,
} from '@boardsesh/db/schema';
import { betaLinkIdentity, type ConnectionContext } from '@boardsesh/shared-schema';
import { transactionWithAfterCommit, type DbTransaction } from '../../../db/after-commit';
import { enqueueBetaReplan } from '../../../services/contribution-points/enqueue';
import { lockAccounts } from '../../../services/lock-accounts';
import { linkEntityId } from '../../../services/report-answers/link-notices';
import { sendReportAnswers, type ReportAnswer } from '../../../services/report-answers/notices';
import { logger } from '../../../utils/logger';
import { invalidateRecentBetaLinksCache } from '../beta-videos/queries';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { requireAdmin } from '../social/roles';
import { findCoveringRemoval } from '../ticks/beta-link-insert';
import { ResolveBetaLinkReportsSchema } from './input';
import { lockReportsOfVideo } from './lock';

type OnClimb = { boardType: string; climbUuid: string };
const climbKey = ({ boardType, climbUuid }: OnClimb) => `${boardType} ${climbUuid}`;

/**
 * The links to this video that are still on and belong to somebody, with who added them
 * and the log they hang on. What a sync wrote has neither, and nothing to tell or free.
 * The two IS NOT NULLs are there for the planner as well: each has a small index of its
 * own, for as long as few links belong to somebody. Past that it reads every link there is,
 * which took 26 ms for 200,000 of them.
 */
function findOwnedLinks(tx: DbTransaction, videoIdentity: string, onClimb: SQL | undefined) {
  return tx
    .select({
      boardType: links.boardType,
      climbUuid: links.climbUuid,
      link: links.link,
      tickUuid: links.tickUuid,
      addedBy: links.createdByUserId,
    })
    .from(links)
    .where(
      and(
        or(isNotNull(links.tickUuid), isNotNull(links.createdByUserId)),
        eq(betaLinkIdentitySql(links.link), videoIdentity),
        onClimb,
        linkNotTakenOff(links),
      ),
    );
}

type Removal = OnClimb & {
  videoIdentity: string;
  reason: BetaLinkReportReasonValue;
  adminId: string;
  ownedLinks: Awaited<ReturnType<typeof findOwnedLinks>>;
};

/**
 * Every climb that holds this video, whoever added it: a link a sync wrote counts ahead of
 * a later video for first beta as well. It reads every link there is, like `findOwnedLinks`
 * past its two small indexes, and only when an admin takes a video off every climb.
 */
function findClimbsHoldingVideo(tx: DbTransaction, videoIdentity: string): Promise<OnClimb[]> {
  return tx
    .selectDistinct({ boardType: links.boardType, climbUuid: links.climbUuid })
    .from(links)
    .where(eq(betaLinkIdentitySql(links.link), videoIdentity));
}

/**
 * Takes the video off. The reason says how far that reaches (`linkNotTakenOff`), so one
 * row would do. Every climb where somebody loses a link gets a row all the same: that is
 * where their log is kept and where `betaLinkTakenOffReason` looks.
 *
 * Returns the climbs it wrote a row for.
 */
async function takeOff(tx: DbTransaction, removal: Removal): Promise<OnClimb[]> {
  const { boardType, climbUuid, videoIdentity, reason, adminId, ownedLinks } = removal;
  const climbs = new Map([[climbKey(removal), { boardType, climbUuid, tickUuid: null as string | null }]]);
  for (const owned of ownedLinks) {
    const tickUuid = climbs.get(climbKey(owned))?.tickUuid ?? owned.tickUuid;
    climbs.set(climbKey(owned), { boardType: owned.boardType, climbUuid: owned.climbUuid, tickUuid });
  }
  const now = new Date();
  const row = { videoIdentity, reason, removedBy: adminId, removedAt: now };
  await tx
    .insert(removals)
    .values([...climbs.values()].map((climb) => ({ ...climb, ...row })))
    .onConflictDoUpdate({
      target: [removals.videoIdentity, removals.boardType, removals.climbUuid],
      set: {
        reason,
        removedBy: adminId,
        removedAt: now,
        tickUuid: sql`COALESCE(excluded.tick_uuid, ${removals.tickUuid})`,
      },
    });
  // A log can have one video. Let go of it, or its climber can't put another one on.
  const ticks = ownedLinks.flatMap(({ tickUuid }) => tickUuid ?? []);
  await tx.update(links).set({ tickUuid: null, boardId: null, angle: null }).where(inArray(links.tickUuid, ticks));
  if (reason === 'NOT_THE_CLIMB') {
    // A video can be on one climb. Without this it could never go on the right one.
    await tx
      .update(links)
      .set({ videoIdentity: null })
      .where(
        and(eq(links.videoIdentity, videoIdentity), eq(links.boardType, boardType), eq(links.climbUuid, climbUuid)),
      );
  }
  return [...climbs.values()];
}

export const betaLinkDecisionMutations = {
  resolveBetaLinkReports: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'beta-link-decision');
    const { boardType, climbUuid, link, decision, upTo, ...picked } = validateInput(
      ResolveBetaLinkReportsSchema,
      input,
      'input',
    );
    const adminId = ctx.userId!;
    const videoIdentity = betaLinkIdentity(link);
    await transactionWithAfterCommit(async (tx) => {
      await lockReportsOfVideo(tx, videoIdentity);
      const waiting = await tx
        .select()
        .from(reports)
        .where(and(eq(reports.videoIdentity, videoIdentity), isNull(reports.resolvedAt)));
      const here = climbKey({ boardType, climbUuid });
      const seen = waiting.filter((report) => climbKey(report) === here && report.id <= upTo);
      if (seen.length === 0) {
        throw new GraphQLError('Something changed. Look at this link again', {
          extensions: { code: 'BETA_LINK_REPORTS_CHANGED' },
        });
      }
      const gravest = BETA_LINK_REPORT_REASONS.find((known) => seen.some((report) => report.reason === known));
      const reason = picked.reason ?? gravest!;
      const isTakenOff = decision === 'TAKE_OFF';
      const isOffEveryClimb = isTakenOff && reason !== 'NOT_THE_CLIMB';
      // Off every climb is all we can do about a video. So that answers every report of
      // it, also those that this admin wasn't shown, and nothing about it waits after.
      // Anything less doesn't: a report they didn't see can ask for more.
      const answered = isOffEveryClimb ? waiting : seen;
      const onClimb = and(eq(links.boardType, boardType), eq(links.climbUuid, climbUuid));
      const ownedLinks = isTakenOff
        ? await findOwnedLinks(tx, videoIdentity, isOffEveryClimb ? undefined : onClimb)
        : [];
      const accounts = await lockAccounts(tx, [
        adminId,
        ...answered.map(({ reporterId }) => reporterId),
        ...ownedLinks.map(({ addedBy }) => addedBy),
      ]);

      if (isTakenOff) {
        const removedFrom = await takeOff(tx, { boardType, climbUuid, videoIdentity, reason, adminId, ownedLinks });
        // A taken-off link neither earns nor counts ahead of a later video for first beta,
        // but the contribution worker only sees that when it replans the climb. Under the
        // video's lock, like a new link's key (`describeNewBetaLink`, then the insert).
        const holding = isOffEveryClimb ? await findClimbsHoldingVideo(tx, videoIdentity) : [];
        await enqueueBetaReplan(tx, [...removedFrom, ...holding]);
      }
      // Reports that came in while it was taken off this climb still wait. Nobody may
      // hear from us then that it is on.
      const isOff = isTakenOff || (await findCoveringRemoval(boardType, climbUuid, link, tx)) !== null;
      await tx
        .update(reports)
        .set({ outcome: isOff ? 'TAKE_OFF' : 'LEAVE_ON', resolvedAt: new Date(), resolvedBy: adminId })
        .where(
          inArray(
            reports.id,
            answered.map(({ id }) => id),
          ),
        );

      const notices = new Map<string, ReportAnswer>();
      const tell = (recipientId: string | null, type: ReportAnswer['type'], about: OnClimb & { link: string }) => {
        const once = `${recipientId} ${climbKey(about)}`;
        if (recipientId && accounts.has(recipientId) && !notices.has(once)) {
          notices.set(once, { recipientId, type, entityId: linkEntityId(about) });
        }
      };
      for (const report of answered) {
        tell(report.reporterId, isOff ? 'beta_link_report_taken_off' : 'beta_link_report_left_on', report);
      }
      // After the reporters: who reported their own link hears once, that we took it off.
      for (const owned of ownedLinks) {
        tell(owned.addedBy, 'beta_link_taken_off', owned);
      }
      await sendReportAnswers(tx, [...notices.values()]);
    });
    if (decision === 'TAKE_OFF') {
      await invalidateRecentBetaLinksCache();
    }
    logger.info('[Reports] Beta link reports answered', { boardType, climbUuid, videoIdentity, decision, adminId });
    return true;
  },
};
