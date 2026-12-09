import { and, eq, inArray, isNotNull, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  gymMcpWriteReceipts,
  oauthAccessToken,
  oauthAppPolicy,
  oauthClient,
  oauthConnections,
  oauthConsent,
  oauthConsentInteractions,
  oauthMcpClientPolicy,
  oauthRefreshAncestors,
  oauthRefreshToken,
  oauthSubjects,
} from '@boardsesh/db/schema/auth';
import { isPartnerSweepBusy, type PartnerSweepDatabase } from '../auth/partner/retention';

/** A metadata client nobody has connected is kept this long after it was last registered or refreshed. */
export const UNCONNECTED_GYM_MCP_CLIENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The switch for this sweep (docs/auth/better-auth-rollout.md, section 1). Off
 * unless set to `on`: deleting these rows waits for the owner's decision.
 */
export const GYM_MCP_UNCONNECTED_CLIENT_SWEEP_ENV = 'GYM_MCP_UNCONNECTED_CLIENT_SWEEP';

export function unconnectedGymMcpClientSweepEnabled(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return environment[GYM_MCP_UNCONNECTED_CLIENT_SWEEP_ENV]?.trim().toLowerCase() === 'on';
}

/** The `oauth_mcp_client_policy` column defaults. A row with other caps was tuned by an admin and stays. */
const DEFAULT_MCP_CLIENT_CAPS = { maxActiveConnections: 10_000, maxNewConnectionsPerDay: 1000 } as const;

const BATCH_SIZE = 200;
const MAX_BATCHES = 50;

type SweepTransaction = Parameters<Parameters<PartnerSweepDatabase['transaction']>[0]>[0];

/**
 * An `oauth_client` row for a gym MCP metadata client (CIMD) is written the
 * first time anyone, signed in or not, starts an authorization with its
 * `client_id`. Persisting only after consent would mean changing how the
 * provider loads a client, so instead this deletes the rows nobody went on to
 * use: no connection, consent, token, consent screen or subject ever, not
 * touched for seven days, not developer-owned, not disabled, not suspended and
 * with the default caps (a suspension or tuned cap must outlive the row's next
 * registration, so those stay). The next authorization with that `client_id`
 * registers it again from its document.
 */
function unconnectedClients(transaction: SweepTransaction, cutoff: Date) {
  const noRowFor = (table: PgTable, clientIdColumn: AnyPgColumn) =>
    notExists(
      transaction
        .select({ one: sql`1` })
        .from(table)
        .where(eq(clientIdColumn, oauthClient.clientId)),
    );
  return transaction
    .select({ clientId: oauthClient.clientId })
    .from(oauthClient)
    .where(
      and(
        eq(oauthClient.clientDiscoveryId, 'cimd'),
        isNull(oauthClient.userId),
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false)),
        or(
          and(isNotNull(oauthClient.updatedAt), lt(oauthClient.updatedAt, cutoff)),
          and(isNull(oauthClient.updatedAt), lt(oauthClient.createdAt, cutoff)),
        ),
        noRowFor(oauthConnections, oauthConnections.clientId),
        noRowFor(oauthConsent, oauthConsent.clientId),
        noRowFor(oauthAccessToken, oauthAccessToken.clientId),
        noRowFor(oauthRefreshToken, oauthRefreshToken.clientId),
        noRowFor(oauthRefreshAncestors, oauthRefreshAncestors.clientId),
        noRowFor(oauthConsentInteractions, oauthConsentInteractions.clientId),
        noRowFor(oauthSubjects, oauthSubjects.clientId),
        noRowFor(gymMcpWriteReceipts, gymMcpWriteReceipts.clientId),
        noRowFor(oauthAppPolicy, oauthAppPolicy.clientId),
        notExists(
          transaction
            .select({ one: sql`1` })
            .from(oauthMcpClientPolicy)
            .where(
              and(
                eq(oauthMcpClientPolicy.clientId, oauthClient.clientId),
                or(
                  isNotNull(oauthMcpClientPolicy.suspendedAt),
                  ne(oauthMcpClientPolicy.maxActiveConnections, DEFAULT_MCP_CLIENT_CAPS.maxActiveConnections),
                  ne(oauthMcpClientPolicy.maxNewConnectionsPerDay, DEFAULT_MCP_CLIENT_CAPS.maxNewConnectionsPerDay),
                ),
              ),
            ),
        ),
      ),
    )
    .limit(BATCH_SIZE)
    .for('update', { skipLocked: true });
}

/**
 * Deletes metadata clients nobody connected (see `unconnectedClients`). Runs in
 * the hourly partner OAuth sweep, in short transactions that skip any row a live
 * request holds. Returns how many it deleted; a busy database ends the run early.
 */
export async function sweepUnconnectedGymMcpClients(
  database: PartnerSweepDatabase,
  now = new Date(),
): Promise<{ deleted: number; busy: boolean }> {
  const cutoff = new Date(now.getTime() - UNCONNECTED_GYM_MCP_CLIENT_RETENTION_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    let batchDeleted: number;
    try {
      batchDeleted = await database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select set_config('lock_timeout', '100ms', true),
                     set_config('statement_timeout', '1s', true)`,
        );
        const removed = await transaction
          .delete(oauthClient)
          .where(inArray(oauthClient.clientId, unconnectedClients(transaction, cutoff)))
          .returning({ clientId: oauthClient.clientId });
        return removed.length;
      });
    } catch (error) {
      if (isPartnerSweepBusy(error)) {
        return { deleted, busy: true };
      }
      throw error;
    }
    deleted += batchDeleted;
    if (batchDeleted < BATCH_SIZE) {
      break;
    }
  }
  return { deleted, busy: false };
}
