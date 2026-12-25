/**
 * Account deletion in the contribution ledger (plan 5.5): once an account is
 * gone, nothing in the ledger may name or point at it.
 *
 * `deleteAccount` purges the account's `logbook_changes` rows in the same
 * transaction as the users delete, so the cascaded tick deletes never reach
 * the tail. It drops an `account:<userId>` key in the outbox instead
 * (`enqueueClosedAccount`). Other deletion paths that leave the change rows
 * reach the same code through the facts the tail removes.
 *
 * For each closed account the worker:
 * 1. deletes every fact and blocker of theirs and replans the buckets those
 *    facts fed (their own weeks, the setter's, other raters' scarce flags),
 *    so no planner counts a send that is gone;
 * 2. revokes any row they still cause as actor;
 * 3. anonymises every row they caused, live or revoked: no actor, no tick and
 *    a `source_id` of `closed:` and an id. All of one closed actor's rows on
 *    one climb for one earner share the lowest of their ids, so a sender
 *    whose setting rows there were taken back more than once (an early row
 *    made private, then a later one) still counts as one sender in the
 *    history, as it did while the account was live. The earner keeps a
 *    "Send removed" row (an inviter, "Invite no longer counts");
 * 4. rewrites the `source_id` of the invite vetoes and their audit
 *    (`contribution_overrides`, `contribution_override_events`) that name a
 *    closed invitee, to `closed:` and a token that never holds the account id
 *    (`referral-integration.md` 5.4). The invitee's `referrals` row has
 *    already cascaded, so the veto is moot; nothing is deleted.
 */
import { and, eq, inArray, isNull, min, sql } from 'drizzle-orm';
import {
  contributionOverrideEvents,
  contributionOverrides,
  contributionPoints,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { enqueueContributionDirty } from '@boardsesh/db/queries';
import {
  CONTRIBUTION_KIND_FAMILIES,
  isContributionKind,
  kindFamilyOf,
  type ContributionFactChange,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { applyLedgerPlan } from './apply';
import { removeBlockersOfUsers } from './send-blockers';
import { describeFactChanges } from './tick-facts';

const ledger = contributionPoints;
const ACCOUNT_KEY_PREFIX = 'account:';

export function closedAccountKey(userId: string): string {
  return `${ACCOUNT_KEY_PREFIX}${userId}`;
}

/** The account a `closedAccountKey` names, or null for any other outbox key. */
export function closedAccountIdOf(groupKey: string): string | null {
  const userId = groupKey.startsWith(ACCOUNT_KEY_PREFIX) ? groupKey.slice(ACCOUNT_KEY_PREFIX.length) : '';
  return userId.length > 0 ? userId : null;
}

/** Called in the deletion's own transaction, before the account's change rows are purged. */
export async function enqueueClosedAccount(transaction: FeedTransaction, userId: string): Promise<void> {
  await enqueueContributionDirty(transaction, [closedAccountKey(userId)], 'account_deleted');
}

/** The candidates whose account no longer exists. A live account is never touched. */
export async function closedAccountIds(
  transaction: FeedTransaction,
  candidateIds: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(candidateIds)];
  if (unique.length === 0) {
    return [];
  }
  const live = await transaction.select({ id: users.id }).from(users).where(inArray(users.id, unique));
  const liveIds = new Set(live.map((account) => account.id));
  return unique.filter((userId) => !liveIds.has(userId));
}

export type ClosedAccounts = { userIds: string[]; changes: ContributionFactChange[] };

/** Step 1: delete every fact of the closed accounts and describe each one as a removed send. */
export async function removeClosedAccountFacts(
  transaction: FeedTransaction,
  candidateIds: readonly string[],
): Promise<ClosedAccounts> {
  const userIds = await closedAccountIds(transaction, candidateIds);
  if (userIds.length === 0) {
    return { userIds, changes: [] };
  }
  const removed = await transaction
    .delete(contributionTickFacts)
    .where(inArray(contributionTickFacts.userId, userIds))
    .returning();
  // Their imports only ever blocked their own first sends, which went with their facts.
  await removeBlockersOfUsers(transaction, userIds);
  const changes = await describeFactChanges(
    transaction,
    removed.map((fact) => ({ before: fact, after: null })),
  );
  return { userIds, changes };
}

/**
 * Steps 2 and 3, after the page's replan. A row the replan already revoked is
 * only anonymised; one still live (outside every replanned scope) is revoked
 * first, through the same path that keeps the totals right.
 */
export async function anonymiseClosedAccounts(transaction: FeedTransaction, userIds: readonly string[]) {
  if (userIds.length === 0) {
    return { revoked: 0, anonymised: 0 };
  }
  const stillLive = await transaction
    .select({ id: ledger.id, kind: ledger.kind })
    .from(ledger)
    .where(and(inArray(ledger.actorId, [...userIds]), isNull(ledger.revokedAt)));
  const { revoked } = await applyLedgerPlan(transaction, {
    insert: [],
    supersede: [],
    restore: [],
    revoke: stillLive.map(({ id, kind }) => ({
      id,
      reason: isContributionKind(kind) && kindFamilyOf(kind) === 'referral' ? 'invite_removed' : 'send_removed',
    })),
  });
  // Every row is revoked by now and the unique index covers live rows only,
  // so a shared source cannot collide; no planner names a `closed:` source,
  // so none of these rows is ever restored.
  const closedRows = transaction
    .select({
      id: ledger.id,
      sharedId:
        sql<number>`min(${ledger.id}) OVER (PARTITION BY ${ledger.userId}, ${ledger.actorId}, ${ledger.boardType}, ${ledger.climbUuid})`.as(
          'shared_id',
        ),
    })
    .from(ledger)
    .where(inArray(ledger.actorId, [...userIds]))
    .as('closed_rows');
  const anonymised = await transaction
    .update(ledger)
    .set({ actorId: null, tickUuid: null, sourceId: sql`'closed:' || ${closedRows.sharedId}` })
    .from(closedRows)
    .where(eq(ledger.id, closedRows.id))
    .returning({ id: ledger.id });
  await anonymiseInviteVetoes(transaction, userIds);
  return { revoked, anonymised: anonymised.length };
}

const REFERRAL_KINDS = [...CONTRIBUTION_KIND_FAMILIES.referral];
const overrides = contributionOverrides;
const events = contributionOverrideEvents;

/**
 * Step 4. One token per (inviter, closed invitee) pair, the same in both
 * tables, so an override still matches its history and two invitees of one
 * inviter never collide on the overrides key: the pair's lowest audit row id,
 * or for a veto with no audit row a fresh value of the audit table's id
 * sequence, which no other pair can hold. `'closed:<account id>'` would keep
 * the deleted climber's id, joinable to other systems.
 */
async function anonymiseInviteVetoes(transaction: FeedTransaction, userIds: readonly string[]): Promise<void> {
  const closedIds = [...userIds];
  const vetoes = await transaction
    .selectDistinct({ userId: overrides.userId, sourceId: overrides.sourceId })
    .from(overrides)
    .where(and(inArray(overrides.kind, REFERRAL_KINDS), inArray(overrides.sourceId, closedIds)));
  const audited = await transaction
    .select({ userId: events.userId, sourceId: events.sourceId, firstId: min(events.id) })
    .from(events)
    .where(and(inArray(events.kind, REFERRAL_KINDS), inArray(events.sourceId, closedIds)))
    .groupBy(events.userId, events.sourceId);
  const pairs = new Map<string, { userId: string; sourceId: string; firstId: number | null }>();
  for (const pair of [...audited, ...vetoes.map((veto) => ({ ...veto, firstId: null }))]) {
    const key = `${pair.userId}\u0000${pair.sourceId}`;
    pairs.set(key, pairs.get(key) ?? pair);
  }
  for (const { userId, sourceId, firstId } of pairs.values()) {
    const token = firstId ?? (await freshAuditId(transaction));
    const closedSource = `closed:${token}`;
    const samePair = (table: typeof overrides | typeof events) =>
      and(eq(table.userId, userId), eq(table.sourceId, sourceId), inArray(table.kind, REFERRAL_KINDS));
    await transaction.update(overrides).set({ sourceId: closedSource }).where(samePair(overrides));
    await transaction.update(events).set({ sourceId: closedSource }).where(samePair(events));
  }
}

async function freshAuditId(transaction: FeedTransaction): Promise<number> {
  const [row] = await transaction.execute<{ id: string }>(
    sql`SELECT nextval(pg_get_serial_sequence('contribution_override_events', 'id'))::text AS id`,
  );
  return Number(row.id);
}

/** The outbox keys of this page that close an account, split from the group keys the planners read. */
export function splitClosedAccountKeys<Entry extends { groupKey: string }>(entries: readonly Entry[]) {
  const accountIds: string[] = [];
  const groupEntries: Entry[] = [];
  for (const entry of entries) {
    const userId = closedAccountIdOf(entry.groupKey);
    if (userId) {
      accountIds.push(userId);
    } else {
      groupEntries.push(entry);
    }
  }
  return { accountIds, groupEntries };
}
