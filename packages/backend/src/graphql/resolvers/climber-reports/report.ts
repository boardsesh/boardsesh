import { eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climberReports as reports, userProfiles, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { blockStanding } from '../../../services/block-checks';
import { ONE_DAY } from '../../../services/hosted-beta/lifecycle';
import { lockAccounts } from '../../../services/lock-accounts';
import { logger } from '../../../utils/logger';
import { accountFields, describeClimber } from '../climb-videos/list';
import { notFound } from '../privacy/errors';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { ReportClimberSchema } from './input';

const REPORTS_A_MINUTE = 5;
const REPORTS_A_DAY = 10;
const REPORTED_CLIMBER_LOCK = 0x434c5250;

export const climberReportMutations = {
  // Nothing anybody can see changes here, and no number of reports changes that: a
  // person is not a video, so only an admin does something about one.
  reportClimber: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, REPORTS_A_MINUTE, 'climber-report');
    await applyRateLimit(ctx, REPORTS_A_DAY, 'climber-report', { windowMs: ONE_DAY });
    const { userId: climberId, reason, note } = validateInput(ReportClimberSchema, args);
    const reporterId = ctx.userId!;
    if (climberId === reporterId) {
      throw new GraphQLError('Cannot report yourself', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    // The same answer as for an account that isn't there, or a report would tell who
    // blocks you. Both are read either way: a quicker answer would tell it as well.
    // Somebody you block yourself can be reported.
    const [{ isMissing }, [account]] = await Promise.all([
      blockStanding(reporterId, climberId),
      db.select({ id: users.id }).from(users).where(eq(users.id, climberId)),
    ]);
    if (isMissing || !account) {
      notFound();
    }
    const isNew = await db.transaction(async (tx) => {
      // One at a time per reported climber, so that their reports become visible in the
      // order of their ids. An admin answers everything up to the last one they saw, and
      // without this a slower report could get in below it.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${REPORTED_CLIMBER_LOCK}, hashtext(${climberId}))`);
      await lockAccounts(tx, [reporterId, climberId]);
      const [climber] = await tx
        .select(accountFields)
        .from(users)
        .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
        .where(eq(users.id, climberId));
      if (!climber) {
        // Deleted since.
        notFound();
      }
      const { displayName: seenName, avatarUrl: seenAvatarUrl } = describeClimber(climber);
      const added = await tx
        .insert(reports)
        .values({ climberId, reporterId, reason, note, seenName, seenAvatarUrl, createdAt: new Date() })
        .onConflictDoNothing({
          target: [reports.climberId, reports.reporterId],
          where: sql`${reports.resolvedAt} IS NULL AND ${reports.reporterId} IS NOT NULL`,
        })
        .returning({ id: reports.id });
      return added.length > 0;
    });
    if (isNew) {
      // Never who reported.
      logger.info('[Reports] Climber reported', { climberId, reason });
    }
    return true;
  },
};
