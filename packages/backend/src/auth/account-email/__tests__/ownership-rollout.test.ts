import { randomUUID, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect, vi, afterEach } from 'vite-plus/test';
import { accountEmailProof } from '@boardsesh/db/queries/account-email';
import {
  accountEmailRequests,
  authAccount,
  authEmailProjection,
  authEmailReservations,
  authEmailReservationMembers,
  authEmailVerificationState,
  authEmailVerificationTokens,
  users,
  userCredentials,
} from '@boardsesh/db/schema/auth';
import { createEnvironment } from '../../authority/__tests__/environment';
import { prepareProjectionUnderUsersTableLock, retiredEmailKey } from '../../current-store/email-reservations';
import { confirmAccountEmail, issueAccountEmail } from '../requests';
import { importAccountEmailProofs, pruneAccountEmailRequests } from '../history';

afterEach(() => vi.unstubAllEnvs());
describe('email verification rollout', () => {
  it.each(['current-store', 'better-auth'] as const)(
    'moves the reservation and preserves the user under %s',
    async (writerAuthority) => {
      vi.stubEnv('CURRENT_STORE_DELETED_EMAIL_KEY', randomBytes(32).toString('hex'));
      vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
      const { database, close } = await createEnvironment();
      try {
        const userId = randomUUID();
        const email = 'start@example.test';
        const newEmail = 'finish@example.test';
        const passwordHash = randomBytes(32).toString('hex');
        const [user] = await database.insert(users).values({ id: userId, email }).returning();
        await database.insert(userCredentials).values({ userId, passwordHash });
        if (writerAuthority === 'better-auth') {
          await database.insert(authAccount).values({
            id: randomUUID(),
            userId,
            providerId: 'credential',
            accountId: userId,
            sourceGeneration: 0,
            password: passwordHash,
            updatedAt: new Date(),
          });
        }
        const projectionId = randomUUID();
        await database.transaction(async (transaction) => {
          await prepareProjectionUnderUsersTableLock(transaction, { projectionId });
          await transaction.update(authEmailProjection).set({ phase: 'enforced', writerAuthority });
        });
        const change = {
          purpose: 'change' as const,
          email,
          newEmail,
          locale: 'en',
          password: { userId, generation: 0, passwordHash, createdAt: user.createdAt },
        };
        const { notice } = await issueAccountEmail(database, change);
        const retired = 'retired@example.test';
        await database.insert(authEmailReservations).values({
          normalizedEmail: retiredEmailKey(retired),
          basisProjectionId: projectionId,
          state: 'blocked_deleted',
          ownerUserId: null,
        });
        expect(await issueAccountEmail(database, { ...change, newEmail: retired })).toEqual({
          reply: { status: 'conflict' },
        });
        if (notice?.purpose !== 'change') {
          throw new Error('Missing confirmation');
        }
        expect(await confirmAccountEmail(database, notice.token)).toMatchObject({ reply: { status: 'confirmed' } });
        expect(await database.select().from(users)).toMatchObject([
          { id: userId, email: newEmail, emailVerified: expect.any(Date) },
        ]);
        expect(
          await database.select().from(authEmailReservations).where(eq(authEmailReservations.ownerUserId, userId)),
        ).toMatchObject([{ normalizedEmail: newEmail, ownerUserId: userId }]);
        expect(await database.select().from(authEmailReservationMembers)).toMatchObject([
          { normalizedEmail: newEmail, userId },
        ]);
        expect(await accountEmailProof(database, userId, newEmail)).toMatchObject({ source: 'change' });
      } finally {
        await close();
      }
    },
    30000,
  );
  it('imports only consumed receipts for the same user and address, and prunes expired links', async () => {
    const { database, close } = await createEnvironment();
    try {
      const issuedAt = new Date(Date.now() - 10000);
      const consumedAt = new Date(Date.now() - 5000);
      const expiresAt = new Date(Date.now() + 50000);
      for (const id of ['confirmed', 'automatic', 'moved', 'unused']) {
        const email = id + '@example.test';
        await database
          .insert(users)
          .values({ id, email, emailVerified: issuedAt, createdAt: new Date(issuedAt.getTime() - 1000) });
        if (id === 'automatic') {
          continue;
        }
        const deliveredEmail = id === 'moved' ? 'before@example.test' : email;
        await database
          .insert(authEmailVerificationState)
          .values({ userId: id, purpose: 'email-verification', generation: 1 });
        await database.insert(authEmailVerificationTokens).values({
          userId: id,
          purpose: 'email-verification',
          deliveredEmail,
          normalizedEmail: deliveredEmail,
          subjectGeneration: 0,
          issuanceGeneration: 1,
          tokenHash: randomBytes(32).toString('hex'),
          issuedAt,
          expiresAt,
          consumedAt: id === 'unused' ? null : consumedAt,
        });
      }
      expect(await importAccountEmailProofs(database, false)).toEqual({ eligible: 1, imported: 0 });
      expect(await importAccountEmailProofs(database, true)).toEqual({ eligible: 1, imported: 1 });
      expect(await importAccountEmailProofs(database, true)).toEqual({ eligible: 0, imported: 0 });
      expect(await accountEmailProof(database, 'confirmed', 'confirmed@example.test')).toMatchObject({
        source: 'confirmation',
        verifiedAt: consumedAt,
      });
      for (const id of ['automatic', 'unused']) {
        await issueAccountEmail(database, { purpose: 'verify', email: id + '@example.test', locale: 'en' });
      }
      await database
        .update(accountEmailRequests)
        .set({ expiresAt: issuedAt })
        .where(eq(accountEmailRequests.userId, 'unused'));
      expect(await pruneAccountEmailRequests(database)).toBe(1);
      expect(await database.select().from(accountEmailRequests)).toMatchObject([{ userId: 'automatic' }]);
    } finally {
      await close();
    }
  }, 30000);
});
