import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ClimberReportDecision, ClimberReportReason, ClimberReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climberReportMutations, climberReportQueries } from '../../graphql/resolvers/climber-reports';
import { socialNotificationQueries } from '../../graphql/resolvers/social/notifications';
import { viewer } from './climb-video-world';

export async function countWaiting() {
  const [{ waiting }] = await db.execute<{ waiting: number }>(sql`
    SELECT count(*)::int AS waiting FROM pg_stat_activity
    WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`);
  return waiting;
}

/** Returns once so many statements wait for another transaction. */
export const untilWaiting = (waiting: number) => expect.poll(countWaiting, { timeout: 5_000 }).toBe(waiting);

type Page = { limit?: number; cursor?: string | null };

/** Sam, who gets reported, an admin, and one call for each thing people can do about Sam. */
export async function climberReportWorld() {
  await db.delete(schema.climberReports);

  async function addPerson(name = 'anybody') {
    const id: string = randomUUID();
    await db.insert(schema.users).values({ id, name, email: id + '@example.test' });
    return id;
  }
  async function addAdmin(boardType: string | null = null) {
    const userId = await addPerson('admin');
    await db.insert(schema.communityRoles).values({ userId, role: 'admin', boardType });
    return userId;
  }
  const sam = await addPerson('Sam');
  const admin = await addAdmin();

  const report = (
    reporterId: string,
    {
      climberId = sam,
      reason = 'BULLYING',
      note,
    }: { climberId?: string; reason?: ClimberReportReason; note?: string } = {},
  ) => climberReportMutations.reportClimber(null, { userId: climberId, reason, note }, viewer(reporterId));
  const queue = (page: Page = {}, adminId = admin): Promise<ClimberReviewPage> =>
    climberReportQueries.climberReports(null, page, viewer(adminId));
  const inQueue = async (climberId = sam) =>
    (await queue({ limit: 50 })).items.find(({ climber }) => climber.id === climberId);
  const resolve = (
    args: { upTo: string; climberId?: string; decision?: ClimberReportDecision; note?: string },
    adminId = admin,
  ) =>
    climberReportMutations.resolveClimberReports(
      null,
      { climberId: sam, decision: 'NOTHING_TO_DO', ...args },
      viewer(adminId),
    );
  /** Answers what is in the queue right now. */
  const answer = async (climberId = sam) => resolve({ climberId, upTo: (await inQueue(climberId))!.upTo });

  const reports = (climberId = sam) =>
    db
      .select()
      .from(schema.climberReports)
      .where(eq(schema.climberReports.climberId, climberId))
      .orderBy(asc(schema.climberReports.id));
  /** What is in this person's feed. */
  const heardBy = async (userId: string) =>
    (await socialNotificationQueries.notifications(null, { limit: 50 }, viewer(userId))).notifications;

  return { sam, admin, addPerson, addAdmin, report, queue, inQueue, resolve, answer, reports, heardBy };
}

export type ClimberReportWorld = Awaited<ReturnType<typeof climberReportWorld>>;
