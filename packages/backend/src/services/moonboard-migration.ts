import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { encryptMoonBoardCredential } from '@boardsesh/crypto';
import { createPool } from '@boardsesh/db/client';
import {
  linkMoonBoardMigrationAccount,
  requestMoonBoardMigration,
  getMoonBoardMigrationStatus,
  cancelMoonBoardMigration,
  disconnectMoonBoardMigrationAccount,
} from '@boardsesh/db/moonboard';
import { consumeRateLimitRedis } from '../utils/redis-rate-limiter';
import { checkRateLimit } from '../utils/rate-limiter';
import {
  verifyMoonBoardCredentials,
  MoonBoardVerificationRejected,
  type MoonBoardCredentialVerifier,
} from './moonboard-migration-verifier';
import { assertMoonBoardCredentialKey } from './moonboard-credential-key';

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
/** Budgets charge every attempt before provider login, including failed logins. */
export async function admitMoonBoardLinkAttempt(userId: string, username: string): Promise<void> {
  const identities = [`moonboard-user:${digest(userId)}`, `moonboard-account:${digest(username.trim().toLowerCase())}`];
  for (const identity of identities) {
    // Sliding local cooldown also covers adjacent distributed fixed-window buckets.
    checkRateLimit(`${identity}:link-cooldown`, 1, 60_000);
    await consumeRateLimitRedis(identity, 'moonboard-link-minute', 1, 60_000);
    await consumeRateLimitRedis(identity, 'moonboard-link-hour', 3, 3_600_000);
  }
}

export function createMoonBoardMigrationService(dependencies: {
  client: () => postgres.Sql;
  verifyCredentials: MoonBoardCredentialVerifier;
  encryptCredential?: (value: string) => string;
  assertCredentialKey?: () => void;
  admitLinkAttempt?: (userId: string, username: string) => Promise<void>;
}) {
  const encryptCredential = dependencies.encryptCredential ?? encryptMoonBoardCredential;
  const assertCredentialKey = dependencies.assertCredentialKey ?? assertMoonBoardCredentialKey;
  return {
    async link(userId: string, username: string, password: string) {
      assertCredentialKey();
      await (dependencies.admitLinkAttempt ?? admitMoonBoardLinkAttempt)(userId, username);
      const verified = await dependencies.verifyCredentials(username, password);
      if (
        typeof verified?.accountId !== 'string' ||
        !verified.accountId.trim() ||
        verified.accountId.length > 256 ||
        typeof verified.username !== 'string' ||
        !verified.username.trim() ||
        verified.username.length > 254
      ) {
        throw new MoonBoardVerificationRejected();
      }
      return linkMoonBoardMigrationAccount(dependencies.client(), userId, {
        accountId: verified.accountId,
        username: verified.username,
        encryptedUsername: encryptCredential(username),
        encryptedPassword: encryptCredential(password),
      });
    },
    request: (userId: string) => requestMoonBoardMigration(dependencies.client(), userId),
    status: (userId: string) => getMoonBoardMigrationStatus(dependencies.client(), userId),
    cancel: (userId: string) => cancelMoonBoardMigration(dependencies.client(), userId),
    disconnect: (userId: string) => disconnectMoonBoardMigrationAccount(dependencies.client(), userId),
  };
}
export const moonBoardMigrationService = createMoonBoardMigrationService({
  client: createPool,
  verifyCredentials: verifyMoonBoardCredentials,
});
