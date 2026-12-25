import { and, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { betaLinkReports as reports, boardBetaLinks as links } from '@boardsesh/db/schema';
import { betaLinkIdentity, type ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { ONE_DAY } from '../../../services/hosted-beta/lifecycle';
import { lockAccounts } from '../../../services/lock-accounts';
import { logger } from '../../../utils/logger';
import { betaPrivacyCondition } from '../shared/beta-privacy';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { ReportBetaLinkSchema } from './input';
import { lockReportsOfVideo } from './lock';

const REPORTS_A_MINUTE = 5;
const REPORTS_A_DAY = 30;

export const betaLinkReportMutations = {
  // Hides the link from the reporter, because every read leaves out what its viewer
  // reported. From everybody else never, for no reason and no number of reports: we
  // don't host the video, so a wrong report would only cost a climb its beta.
  reportBetaLink: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, REPORTS_A_MINUTE, 'beta-link-report');
    await applyRateLimit(ctx, REPORTS_A_DAY, 'beta-link-report', { windowMs: ONE_DAY });
    const { boardType, climbUuid, link, reason, note } = validateInput(ReportBetaLinkSchema, input, 'input');
    const reporterId = ctx.userId!;
    const videoIdentity = betaLinkIdentity(link);
    const isNew = await db.transaction(async (tx) => {
      await lockReportsOfVideo(tx, videoIdentity);
      const accounts = await lockAccounts(tx, [reporterId]);
      // Before anything else: by now the link is out of their sight, and a repeat must
      // not say what became of it.
      const [earlier] = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(
          and(
            eq(reports.reporterId, reporterId),
            eq(reports.videoIdentity, videoIdentity),
            eq(reports.boardType, boardType),
            eq(reports.climbUuid, climbUuid),
          ),
        );
      if (earlier) {
        return false;
      }
      // What `betaLinks` shows them on this climb, and nothing else. That rule has the
      // wall of the climb in it as well, so a private wall takes as long as a link that
      // isn't there. A check of its own before this would be quicker, and tell.
      const shown = await tx
        .select({ link: links.link })
        .from(links)
        .where(and(eq(links.boardType, boardType), eq(links.climbUuid, climbUuid), betaPrivacyCondition(reporterId)));
      const reported = shown.find((candidate) => betaLinkIdentity(candidate.link) === videoIdentity);
      if (!reported || !accounts.has(reporterId)) {
        // One answer for a link that is private, taken off, blocked or never was.
        throw new GraphQLError('This link is already gone', { extensions: { code: 'BETA_LINK_UNAVAILABLE' } });
      }
      await tx.insert(reports).values({
        boardType,
        climbUuid,
        videoIdentity,
        link: reported.link,
        reporterId,
        reason,
        note,
        createdAt: new Date(),
      });
      return true;
    });
    if (isNew) {
      // Never who reported.
      logger.info('[Reports] Beta link reported', { boardType, climbUuid, videoIdentity, reason });
    }
    return true;
  },
};
