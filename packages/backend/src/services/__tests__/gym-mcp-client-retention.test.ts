import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { oauthClient, oauthConnections, oauthMcpClientPolicy } from '@boardsesh/db/schema/auth';
import { db } from '../../db/client';
import { createUser } from '../../auth/partner/__tests__/revocation-fixtures';
import { sweepUnconnectedGymMcpClients, UNCONNECTED_GYM_MCP_CLIENT_RETENTION_MS } from '../gym-mcp-client-retention';

const DAY_MS = 24 * 60 * 60 * 1000;

async function metadataClient(
  overrides: {
    touchedAt?: Date;
    userId?: string;
    disabled?: boolean;
    discovery?: string | null;
    suspended?: boolean;
  } = {},
): Promise<string> {
  const clientId = `https://assistant-${randomUUID()}.example/client.json`;
  const touchedAt = overrides.touchedAt ?? new Date(Date.now() - 30 * DAY_MS);
  await db.insert(oauthClient).values({
    id: randomUUID(),
    clientId,
    clientDiscoveryId: overrides.discovery === undefined ? 'cimd' : overrides.discovery,
    userId: overrides.userId,
    disabled: overrides.disabled ?? false,
    redirectUris: ['https://assistant.example/callback'],
    createdAt: touchedAt,
    updatedAt: touchedAt,
  });
  await db.insert(oauthMcpClientPolicy).values({ clientId, suspendedAt: overrides.suspended ? new Date() : null });
  return clientId;
}

describe('unconnected gym MCP metadata clients', () => {
  it('deletes only old, never-used, unowned, unsuspended metadata clients', async () => {
    const abandoned = await metadataClient();
    const recent = await metadataClient({ touchedAt: new Date(Date.now() - DAY_MS) });
    const suspended = await metadataClient({ suspended: true });
    const disabled = await metadataClient({ disabled: true });
    const developerOwned = await metadataClient({ userId: await createUser('retention-developer') });
    const notMetadata = await metadataClient({ discovery: null });
    const connected = await metadataClient();
    await db.insert(oauthConnections).values({
      id: randomUUID(),
      userId: await createUser('retention-climber'),
      clientId: connected,
      revokedAt: new Date(),
    });
    const kept = [recent, suspended, disabled, developerOwned, notMetadata, connected];

    const result = await sweepUnconnectedGymMcpClients(db);
    expect(result.busy).toBe(false);
    expect(result.deleted).toBeGreaterThanOrEqual(1);

    const remaining = await db
      .select({ clientId: oauthClient.clientId })
      .from(oauthClient)
      .where(inArray(oauthClient.clientId, [abandoned, ...kept]));
    expect(remaining.map((row) => row.clientId).sort()).toEqual([...kept].sort());
    // The policy row goes with its client.
    const policies = await db
      .select({ clientId: oauthMcpClientPolicy.clientId })
      .from(oauthMcpClientPolicy)
      .where(inArray(oauthMcpClientPolicy.clientId, [abandoned]));
    expect(policies).toEqual([]);
  });

  it('keeps a client until a full retention period after it was last touched', async () => {
    const now = Date.now();
    const justInside = await metadataClient({
      touchedAt: new Date(now - UNCONNECTED_GYM_MCP_CLIENT_RETENTION_MS + 60_000),
    });
    await sweepUnconnectedGymMcpClients(db, new Date(now));
    const [kept] = await db
      .select({ clientId: oauthClient.clientId })
      .from(oauthClient)
      .where(inArray(oauthClient.clientId, [justInside]));
    expect(kept?.clientId).toBe(justInside);
    await sweepUnconnectedGymMcpClients(db, new Date(now + 120_000));
    expect(
      await db
        .select()
        .from(oauthClient)
        .where(inArray(oauthClient.clientId, [justInside])),
    ).toEqual([]);
  });
});
