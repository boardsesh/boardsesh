import { randomUUID } from 'node:crypto';
import { and, count, eq, inArray, isNull, lt, notInArray } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { partnerConnectionNotices, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS } from '@boardsesh/db/schema/auth';
import { db } from '../db/client';
import {
  runPartnerConnectionNotices,
  prunePartnerConnectionNotices,
  PARTNER_CONNECTION_NOTICE_RETENTION_MS,
  reportUndeliveredPartnerConnectionNotices,
  resetPartnerConnectionNoticeAlertForTests,
  PARTNER_CONNECTION_NOTICES_PER_RUN,
} from '../services/partner-connection-notices';
import { logger } from '../utils/logger';
import { attachPartnerState, createApp, createUser } from '../auth/partner/__tests__/revocation-fixtures';

async function pendingNotice() {
  const owner = await createUser(`notice-owner-${randomUUID()}`);
  const climber = await createUser(`notice-climber-${randomUUID()}`);
  const clientId = await createApp(owner);
  const rows = await attachPartnerState(climber, clientId);
  // Fixtures intentionally use .invalid; this test needs a deliverable address without calling SMTP.
  const { users } = await import('@boardsesh/db/schema/auth');
  await db
    .update(users)
    .set({ email: `${climber}@example.com` })
    .where(eq(users.id, climber));
  await db
    .insert(partnerConnectionNotices)
    .values({ connectionId: rows.connectionId, generation: 0, userId: climber, clientId });
  return rows.connectionId;
}

describe('durable partner connection notices', () => {
  it('alerts at most once an hour while a notice is undelivered after an hour, with counts only', async () => {
    const connectionId = await pendingNotice();
    await db
      .update(partnerConnectionNotices)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    const errorLine = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    // logger.error is overloaded; these lines are always (message, fields).
    const alerts = () =>
      (errorLine.mock.calls as unknown as Array<[string, Record<string, unknown>]>).filter(
        ([message]) => message === '[PartnerConnectionNotice] Notices undelivered for over an hour',
      );
    try {
      resetPartnerConnectionNoticeAlertForTests();
      await reportUndeliveredPartnerConnectionNotices(db);
      expect(alerts()).toHaveLength(1);
      const fields = alerts()[0][1];
      expect(fields).toEqual({
        notices: expect.any(Number),
        oldest_minutes: expect.any(Number),
        error: expect.any(Error),
      });
      expect(fields.notices).toBeGreaterThanOrEqual(1);
      expect(fields.oldest_minutes).toBeGreaterThanOrEqual(119);
      await reportUndeliveredPartnerConnectionNotices(db);
      expect(alerts()).toHaveLength(1);
      await reportUndeliveredPartnerConnectionNotices(db, new Date(Date.now() + 60 * 60 * 1000));
      expect(alerts()).toHaveLength(2);
    } finally {
      errorLine.mockRestore();
      resetPartnerConnectionNoticeAlertForTests();
      await db
        .update(partnerConnectionNotices)
        .set({ deliveredAt: new Date() })
        .where(eq(partnerConnectionNotices.connectionId, connectionId));
    }
  });

  it('keeps a failed email durable and retries without repeating a delivered notice', async () => {
    const connectionId = await pendingNotice();
    const send = vi.fn().mockRejectedValueOnce(new Error('SMTP unavailable')).mockResolvedValue(undefined);
    await runPartnerConnectionNotices(send);
    let [notice] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    expect(notice.deliveredAt).toBeNull();
    expect(notice.attempts).toBe(1);
    await db
      .update(partnerConnectionNotices)
      .set({ nextAttemptAt: new Date(Date.now() - 1) })
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    await runPartnerConnectionNotices(send);
    [notice] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    expect(notice.deliveredAt).not.toBeNull();
    await runPartnerConnectionNotices(send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reports a notice that gave up once, and never again as undelivered', async () => {
    const connectionId = await pendingNotice();
    await db
      .update(partnerConnectionNotices)
      .set({
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS - 1,
        createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
      })
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    const errorLine = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    const linesNamed = (message: string) =>
      (errorLine.mock.calls as unknown as Array<[string, Record<string, unknown>]>).filter(
        ([line]) => line === message,
      );
    try {
      resetPartnerConnectionNoticeAlertForTests();
      await runPartnerConnectionNotices(vi.fn().mockRejectedValue(new Error('SMTP unavailable')));
      const givenUp = linesNamed('[PartnerConnectionNotice] Notices given up after the last attempt');
      expect(givenUp).toHaveLength(1);
      expect(givenUp[0][1]).toEqual({
        notices: expect.any(Number),
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
        error: expect.any(Error),
      });

      // This notice used its last attempt. The undelivered alert counts only notices still being retried.
      const [given] = await db
        .select({ attempts: partnerConnectionNotices.attempts, deliveredAt: partnerConnectionNotices.deliveredAt })
        .from(partnerConnectionNotices)
        .where(eq(partnerConnectionNotices.connectionId, connectionId));
      expect(given).toEqual({ attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS, deliveredAt: null });
      const [{ undelivered }] = await db
        .select({ undelivered: count() })
        .from(partnerConnectionNotices)
        .where(
          and(
            isNull(partnerConnectionNotices.deliveredAt),
            lt(partnerConnectionNotices.attempts, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS),
            lt(partnerConnectionNotices.createdAt, new Date(Date.now() - 60 * 60 * 1000)),
          ),
        );
      await reportUndeliveredPartnerConnectionNotices(db);
      const undeliveredLines = linesNamed('[PartnerConnectionNotice] Notices undelivered for over an hour');
      expect(undeliveredLines).toHaveLength(undelivered > 0 ? 1 : 0);
      if (undelivered > 0) {
        expect(undeliveredLines[0][1].notices).toBe(undelivered);
      }
    } finally {
      errorLine.mockRestore();
      resetPartnerConnectionNoticeAlertForTests();
    }
  });

  it('stops retrying after the tenth failed delivery', async () => {
    const connectionId = await pendingNotice();
    await db
      .update(partnerConnectionNotices)
      .set({ attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS - 1 })
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    const send = vi.fn().mockRejectedValue(new Error('SMTP unavailable'));
    await runPartnerConnectionNotices(send);
    await db
      .update(partnerConnectionNotices)
      .set({ nextAttemptAt: new Date(Date.now() - 1) })
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    await runPartnerConnectionNotices(send);
    expect(send).toHaveBeenCalledOnce();
    const [notice] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    expect(notice.attempts).toBe(PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS);
    expect(notice.deliveredAt).toBeNull();
  });

  it('does not spend final retries while a claimed batch is waiting for SMTP', async () => {
    const firstConnectionId = await pendingNotice();
    const secondConnectionId = await pendingNotice();
    for (const [index, connectionId] of [firstConnectionId, secondConnectionId].entries()) {
      await db
        .update(partnerConnectionNotices)
        .set({
          attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS - 1,
          nextAttemptAt: new Date(Date.now() - 2000 + index * 1000),
        })
        .where(eq(partnerConnectionNotices.connectionId, connectionId));
    }
    let releaseSmtp!: () => void;
    let smtpStarted!: () => void;
    const blockedSmtp = new Promise<void>((resolve) => {
      releaseSmtp = resolve;
    });
    const started = new Promise<void>((resolve) => {
      smtpStarted = resolve;
    });
    const send = vi
      .fn()
      .mockImplementationOnce(async () => {
        smtpStarted();
        await blockedSmtp;
      })
      .mockResolvedValue(undefined);
    const processing = runPartnerConnectionNotices(send);
    try {
      await started;
      // A process loss here must leave every leased notice eligible after its lease expires.
      for (const connectionId of [firstConnectionId, secondConnectionId]) {
        const [notice] = await db
          .select()
          .from(partnerConnectionNotices)
          .where(eq(partnerConnectionNotices.connectionId, connectionId));
        expect(notice.attempts).toBe(PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS - 1);
        expect(notice.deliveredAt).toBeNull();
      }
    } finally {
      releaseSmtp();
      await processing;
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('retains pending notices and ages terminal notices from their settlement time', async () => {
    const connectionId = await pendingNotice();
    const [original] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    const now = new Date();
    const old = new Date(now.getTime() - PARTNER_CONNECTION_NOTICE_RETENTION_MS - 1);
    const recent = new Date(now.getTime() - 1000);
    const boundary = new Date(now.getTime() - PARTNER_CONNECTION_NOTICE_RETENTION_MS);
    await db.insert(partnerConnectionNotices).values([
      { ...original, generation: 1, createdAt: old, deliveredAt: old },
      {
        ...original,
        generation: 2,
        createdAt: old,
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
        nextAttemptAt: old,
      },
      {
        ...original,
        generation: 3,
        createdAt: old,
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS - 1,
        nextAttemptAt: old,
      },
      { ...original, generation: 4, createdAt: old, deliveredAt: recent },
      {
        ...original,
        generation: 5,
        createdAt: old,
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
        nextAttemptAt: recent,
      },
      { ...original, generation: 6, createdAt: old, deliveredAt: boundary },
      {
        ...original,
        generation: 7,
        createdAt: old,
        attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
        nextAttemptAt: boundary,
      },
    ]);
    expect(await prunePartnerConnectionNotices(db, now)).toBe(2);
    const remaining = await db
      .select({ generation: partnerConnectionNotices.generation })
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    expect(remaining.map(({ generation }) => generation).sort((first, second) => first - second)).toEqual([
      0, 3, 4, 5, 6, 7,
    ]);
  });

  it("sends each app's oldest notice before another app's backlog, once per climber", async () => {
    const { oauthConnections, users } = await import('@boardsesh/db/schema/auth');
    const busyOwner = await createUser(`notice-busy-owner-${randomUUID()}`);
    const busyClientId = await createApp(busyOwner);
    const backlogClimbers = await Promise.all(
      Array.from({ length: PARTNER_CONNECTION_NOTICES_PER_RUN + 5 }, () => createUser('notice-backlog')),
    );
    const hourAgo = Date.now() - 3_600_000;
    for (const [index, climber] of backlogClimbers.entries()) {
      const connectionId = randomUUID();
      await db
        .update(users)
        .set({ email: `${climber}@example.com` })
        .where(eq(users.id, climber));
      await db.insert(oauthConnections).values({ id: connectionId, userId: climber, clientId: busyClientId });
      await db.insert(partnerConnectionNotices).values({
        connectionId,
        generation: 0,
        userId: climber,
        clientId: busyClientId,
        nextAttemptAt: new Date(hourAgo + index * 1000),
      });
    }
    // One climber connecting the same app many times gets one email per run.
    const repeatClimber = backlogClimbers[0];
    const [repeatConnection] = await db
      .select({ id: oauthConnections.id })
      .from(oauthConnections)
      .where(eq(oauthConnections.userId, repeatClimber));
    await db.insert(partnerConnectionNotices).values({
      connectionId: repeatConnection.id,
      generation: 1,
      userId: repeatClimber,
      clientId: busyClientId,
      nextAttemptAt: new Date(hourAgo - 1000),
    });
    const quietConnectionId = await pendingNotice();
    const [quietNotice] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, quietConnectionId));
    // Due notices other test files left in this database would take turns too.
    await db
      .update(partnerConnectionNotices)
      .set({ deliveredAt: new Date() })
      .where(
        and(
          isNull(partnerConnectionNotices.deliveredAt),
          notInArray(partnerConnectionNotices.clientId, [busyClientId, quietNotice.clientId]),
        ),
      );
    const send = vi.fn().mockResolvedValue(undefined);
    await runPartnerConnectionNotices(send);
    const recipients = send.mock.calls.map(([email]) => email as string);
    expect(recipients).toHaveLength(PARTNER_CONNECTION_NOTICES_PER_RUN);
    // The newest notice, but the only one of its app: sent in this run.
    expect(recipients).toContain(`${quietNotice.userId}@example.com`);
    expect(new Set(recipients).size).toBe(recipients.length);
  });

  it('sends one email per run to a climber who connected many apps, and still fills the run', async () => {
    const { oauthConnections, users } = await import('@boardsesh/db/schema/auth');
    const busyClimber = await createUser('notice-many-apps');
    await db
      .update(users)
      .set({ email: `${busyClimber}@example.com` })
      .where(eq(users.id, busyClimber));
    const hourAgo = Date.now() - 3_600_000;
    const apps: string[] = [];
    for (let index = 0; index < PARTNER_CONNECTION_NOTICES_PER_RUN * 3; index += 1) {
      const clientId = await createApp(await createUser('notice-many-apps-owner'));
      apps.push(clientId);
      const connectionId = randomUUID();
      await db.insert(oauthConnections).values({ id: connectionId, userId: busyClimber, clientId });
      await db.insert(partnerConnectionNotices).values({
        connectionId,
        generation: 0,
        userId: busyClimber,
        clientId,
        nextAttemptAt: new Date(hourAgo + index),
      });
    }
    const others = [];
    for (let index = 0; index < PARTNER_CONNECTION_NOTICES_PER_RUN - 1; index += 1) {
      others.push(await pendingNotice());
    }
    const otherClients = (
      await db
        .select({ clientId: partnerConnectionNotices.clientId })
        .from(partnerConnectionNotices)
        .where(inArray(partnerConnectionNotices.connectionId, others))
    ).map(({ clientId }) => clientId);
    await db
      .update(partnerConnectionNotices)
      .set({ deliveredAt: new Date() })
      .where(
        and(
          isNull(partnerConnectionNotices.deliveredAt),
          notInArray(partnerConnectionNotices.clientId, [...apps, ...otherClients]),
        ),
      );
    const send = vi.fn().mockResolvedValue(undefined);
    await runPartnerConnectionNotices(send);
    const recipients = send.mock.calls.map(([email]) => email as string);
    expect(recipients).toHaveLength(PARTNER_CONNECTION_NOTICES_PER_RUN);
    expect(recipients.filter((email) => email === `${busyClimber}@example.com`)).toHaveLength(1);
  });

  it('never starts a send once its claim is about to run out', async () => {
    const first = await pendingNotice();
    const second = await pendingNotice();
    await db
      .update(partnerConnectionNotices)
      .set({ deliveredAt: new Date() })
      .where(
        and(
          isNull(partnerConnectionNotices.deliveredAt),
          notInArray(partnerConnectionNotices.connectionId, [first, second]),
        ),
      );
    const realNow = Date.now();
    const clock = vi.spyOn(Date, 'now');
    try {
      // The first send is slow: by the time it returns, the claim has under a minute left.
      const send = vi.fn().mockImplementation(async () => {
        clock.mockReturnValue(realNow + 4.5 * 60_000);
      });
      await runPartnerConnectionNotices(send);
      expect(send).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
    const rows = await db
      .select()
      .from(partnerConnectionNotices)
      .where(inArray(partnerConnectionNotices.connectionId, [first, second]));
    const unsent = rows.filter((row) => row.deliveredAt === null);
    expect(unsent).toHaveLength(1);
    // Still claimed and not counted as an attempt: the next run after the claim sends it once.
    expect(unsent[0].attempts).toBe(0);
    expect(unsent[0].nextAttemptAt.getTime()).toBeGreaterThan(realNow);
  });

  it('prunes at most 1000 settled notices per batch', async () => {
    const connectionId = await pendingNotice();
    const [original] = await db
      .select()
      .from(partnerConnectionNotices)
      .where(eq(partnerConnectionNotices.connectionId, connectionId));
    const now = new Date();
    const old = new Date(now.getTime() - PARTNER_CONNECTION_NOTICE_RETENTION_MS - 1);
    // The preceding test intentionally leaves terminal rows exactly on its cutoff.
    await prunePartnerConnectionNotices(db, now);
    await db.insert(partnerConnectionNotices).values(
      Array.from({ length: 1001 }, (_, index) => ({
        ...original,
        generation: index + 1,
        deliveredAt: old,
      })),
    );
    expect(await prunePartnerConnectionNotices(db, now)).toBe(1000);
    expect(await db.$count(partnerConnectionNotices, eq(partnerConnectionNotices.connectionId, connectionId))).toBe(2);
    expect(await prunePartnerConnectionNotices(db, now)).toBe(1);
    expect(await db.$count(partnerConnectionNotices, eq(partnerConnectionNotices.connectionId, connectionId))).toBe(1);
  });
});
