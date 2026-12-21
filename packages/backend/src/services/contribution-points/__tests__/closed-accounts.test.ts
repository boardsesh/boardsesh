/**
 * Account deletion in the contribution ledger, through the real `deleteAccount`
 * mutation. Deletion purges the account's change rows in its own transaction,
 * so the worker learns of it from the `account:<userId>` outbox key alone: it
 * drops the account's facts, revokes what they held up and anonymises every
 * row the account caused, including rows revoked long before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import { boardseshTicks, contributionDirty, contributionTickFacts, logbookChanges, users } from '@boardsesh/db/schema';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import {
  ALL_USERS,
  deleteSenderAccount,
  ledgerRows,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  senderContext,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
} from './fixtures';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

async function senderFacts() {
  return db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
}

describe('contribution points after an account deletion', () => {
  it('drops the deleted climber’s facts, then revokes and anonymises their rows as actor', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    expect(await senderFacts()).toHaveLength(3);

    await deleteSenderAccount();
    // The deletion left nothing in the change feed naming the account.
    expect(await db.select().from(logbookChanges).where(eq(logbookChanges.userId, SENDER))).toEqual([]);
    const summary = await settleAndRun();

    expect(summary.changes).toBe(0);
    // One setting row per setter. The sender's own climbing and rating rows went with the account.
    expect(summary.anonymised).toBe(3);
    expect(await senderFacts()).toEqual([]);
    const rows = await ledgerRows();
    // The setters keep "Send removed" rows.
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect([row.revoked, row.revokeReason, row.actorId, row.tickUuid]).toEqual([true, 'send_removed', null, null]);
      expect(row.sourceId).toMatch(/^closed:\d+$/);
    }
    // One climb per setter: the sender's send, early and star rows there share one source.
    for (const setterId of SETTERS) {
      const sources = new Set(rows.filter((row) => row.userId === setterId).map((row) => row.sourceId));
      expect(sources.size).toBe(1);
    }
    const totals = await totalsByUser();
    for (const setterId of SETTERS) {
      expect(totals.get(setterId)?.lifetime).toBe(0);
    }
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });

  it('anonymises rows revoked before the account went, when no send of theirs is left', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(null);
    await settleAndRun();
    const sends = await db
      .select({ uuid: boardseshTicks.uuid })
      .from(boardseshTicks)
      .where(eq(boardseshTicks.userId, SENDER));
    for (const { uuid } of sends) {
      await tickMutations.deleteTick(undefined, { uuid }, senderContext());
    }
    await settleAndRun();
    const revokedBefore = await ledgerRows();
    expect(revokedBefore.every((row) => row.revoked && row.actorId === SENDER)).toBe(true);

    await deleteSenderAccount();
    const summary = await settleAndRun();

    expect([summary.changes, summary.anonymised, summary.revoked]).toEqual([0, 3, 0]);
    const rows = await ledgerRows();
    // The sender's own rows went with the account; the setters' revoked rows stay, anonymised.
    const setterRowsBefore = revokedBefore.filter((row) => row.userId !== SENDER);
    expect(rows.map((row) => [row.actorId, row.tickUuid])).toEqual(setterRowsBefore.map(() => [null, null]));
    // Each row keeps the reason it was revoked for. One climb per setter, so earner and kind name a row.
    const reasons = (ledger: typeof rows) =>
      new Map(ledger.map((row) => [`${row.userId}:${row.kind}`, row.revokeReason]));
    expect(reasons(rows)).toEqual(reasons(setterRowsBefore));
  });

  it('touches nothing for an outbox key naming an account that still exists', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(null);
    await settleAndRun();
    const rowsBefore = await ledgerRows();
    await db.insert(contributionDirty).values({ groupKey: `account:${SENDER}`, reason: 'stale' });
    const summary = await settleAndRun();

    expect(summary.anonymised).toBe(0);
    expect(await ledgerRows()).toEqual(rowsBefore);
    expect(await senderFacts()).toHaveLength(3);
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });
});
