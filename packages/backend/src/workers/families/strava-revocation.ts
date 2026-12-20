import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { integrationCredentials } from '@boardsesh/db/schema';
import { z } from 'zod';
import { getFreshAccessToken } from '../../integrations/credentials';
import { IntegrationHttpError, isStravaAccessRevoked } from '../../integrations/strava';
import { redactIntegrationExports } from '../../integrations/redaction';
import type { BackgroundJobFamilyModule } from './types';

const payload = z.object({ credentialId: z.string().regex(/^\d+$/), connectionGeneration: z.uuid() }).strict();

export const stravaRevocationFamily: BackgroundJobFamilyModule<z.infer<typeof payload>> = {
  name: 'strava-revocation',
  roles: ['maintenance-delivery'],
  payload,
  singletonKey: (request) => `${request.credentialId}:${request.connectionGeneration}`,
  options: {
    expireInSeconds: 120,
    heartbeatSeconds: 30,
    deadlineSeconds: 1800,
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 300,
  },
  async execute(context, request) {
    const condition = and(
      eq(integrationCredentials.id, BigInt(request.credentialId)),
      eq(integrationCredentials.connectionGeneration, request.connectionGeneration),
    );
    const [credential] = await context.database.select().from(integrationCredentials).where(condition).limit(1);
    if (!credential?.encryptedAccessToken || credential.status === 'revoked' || credential.status === 'disconnecting') {
      return;
    }
    let revoked = false;
    try {
      // Expired access tokens do not prove revocation. Check the grant through
      // refresh even for unhealthy links, retaining the generation/CAS fences.
      const accessToken = await getFreshAccessToken(credential, context, { verifyAuthorization: true });
      revoked = await isStravaAccessRevoked(accessToken, context.signal);
    } catch (error) {
      if (error instanceof IntegrationHttpError && error.credentialRejected) {
        revoked = true;
      } else {
        throw error;
      }
    }
    if (!revoked) {
      return;
    }
    await context.transaction(async (transaction) => {
      const changed = await transaction
        .update(integrationCredentials)
        .set({
          status: 'revoked',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          externalAccountId: null,
          externalAccountName: null,
          scopes: null,
          lastSyncAt: null,
          connectionGeneration: randomUUID(),
          autoSyncEnabled: false,
          autoSyncEnabledAt: null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(condition)
        .returning({ id: integrationCredentials.id });
      if (changed.length) {
        await redactIntegrationExports(transaction, credential.userId, 'strava');
      }
    });
  },
};
