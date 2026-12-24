import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { AUTH_PROTOCOL_VERSION } from '@boardsesh/auth-protocol';
import { authenticateWebPassword, registerWebPassword } from '../web-password';
import { requestPasswordRecovery, consumePasswordRecovery } from '../password-recovery';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { accountEmailProof } from '@boardsesh/db/queries/account-email';
import {
  accounts,
  accountEmailProofs,
  authAccount,
  authEmailProjection,
  authEmailReservationMembers,
  authEmailReservations,
  users,
} from '@boardsesh/db/schema/auth';
import { createEnvironment } from '../../authority/__tests__/environment';
import { prepareProjectionUnderUsersTableLock } from '../email-reservations';
import { CURRENT_EMAIL_NORMALIZER_VERSION } from '../foundation-context';
import { resolveLegacyNativeOAuthIdentity } from '../legacy-native-oauth-identity';
import { resolveReservedNativeOAuthIdentity } from '../native-oauth-identity';
import { runPreEnforcementWebOAuth } from '../pre-enforcement-web-oauth';
import { recordWebOAuthIntent, resolveWebOAuthIdentity } from '../web-oauth-identity';

let environment: Awaited<ReturnType<typeof createEnvironment>>;
const email = 'climber@example.test';
const userId = randomUUID();
const subject = randomUUID();
const secret = randomBytes(32).toString('hex');
const authority = {
  expectedProjectionId: randomUUID(),
  expectedNormalizerVersion: CURRENT_EMAIL_NORMALIZER_VERSION,
  expectedWriterEpoch: 1,
};

async function enforce(writerAuthority: 'current-store' | 'better-auth') {
  await environment.database.transaction(async (transaction) => {
    await prepareProjectionUnderUsersTableLock(transaction, { projectionId: authority.expectedProjectionId });
    await transaction.update(authEmailProjection).set({ phase: 'enforced', writerAuthority });
  });
}

async function web(preEnforcement: boolean, address: string | null, verified: boolean) {
  const database = environment.database;
  const binding = { provider: 'apple', flow: randomBytes(32).toString('hex'), actorCookie: null } as const;
  const intent = {
    operation: 'intent',
    webOAuthProtocolVersion: 1,
    requestId: randomUUID(),
    issuedAt: new Date().toISOString(),
    payload: binding,
  } as const;
  const reply = preEnforcement
    ? await runPreEnforcementWebOAuth(database, secret, intent)
    : await recordWebOAuthIntent(database, authority, secret, intent);
  expect(reply.outcome).toBe('recorded');
  const command = {
    ...intent,
    operation: 'resolve',
    requestId: randomUUID(),
    credentialProofVersion: 1,
    payload: { ...binding, subject, email: address, emailVerified: verified, name: 'Updated', image: null },
  } as const;
  return preEnforcement
    ? runPreEnforcementWebOAuth(database, secret, command)
    : resolveWebOAuthIdentity(database, authority, secret, command);
}

async function native(legacy: boolean, address: string | null, verified: boolean) {
  const identity = { sub: subject, email: address, emailVerified: verified, name: 'Updated' };
  if (legacy) {
    const result = await environment.database.transaction((transaction) =>
      resolveLegacyNativeOAuthIdentity(transaction, 'google', identity),
    );
    return result.status === 'ok' ? result.userId : null;
  }
  const result = await environment.database.transaction((transaction) =>
    resolveReservedNativeOAuthIdentity(transaction, authority, 'google', identity),
  );
  return 'userId' in result ? result.userId : null;
}

describe.each(['legacy', 'current-store', 'better-auth'] as const)('required provider email proof (%s)', (writer) => {
  const legacy = writer === 'legacy';
  beforeAll(async () => {
    environment = await createEnvironment();
  });
  afterAll(async () => {
    await environment?.close();
  });
  beforeEach(async () => {
    // Only the pre-enforcement writers require mirroring off. Both enforced
    // writers inherit the suite setting so CI exercises the mirrored paths.
    if (legacy) {
      vi.stubEnv('AUTH_IDENTITY_MIRROR', 'off');
    }
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    vi.stubEnv('CURRENT_STORE_WEB_CREDENTIAL_PROOF_MODE', 'required');
    const database = environment.database;
    await database.delete(authEmailReservationMembers);
    await database.delete(authEmailReservations);
    await database.delete(authEmailProjection);
    await database.delete(users);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  if (writer !== 'legacy') {
    it.each(['required', 'optional', 'drain'])(
      'requires inbox recovery before a pre-link password can sign in (%s)',
      async (mode) => {
        const { database } = environment;
        vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', mode);
        await enforce(writer);
        const policy = { ...authority, emailVerificationEnabled: mode === 'required' };
        const command = () =>
          ({ protocolVersion: AUTH_PROTOCOL_VERSION, requestId: randomUUID(), issuedAt: Date.now() }) as const;
        const login = (password: string) =>
          authenticateWebPassword(database, policy, {
            ...command(),
            operation: 'password',
            credentialProofVersion: 1,
            payload: { email, password },
          });
        const original = 'original-unverified-password';
        const registration = await registerWebPassword(database, policy, {
          ...command(),
          operation: 'register',
          payload: { email, password: original },
        });
        if (registration.outcome !== 'created') {
          throw new Error('Expected password registration');
        }
        expect(registration.requiresVerification).toBe(mode === 'required');
        expect(await accountEmailProof(database, registration.userId, email)).toBeNull();
        if (mode !== 'required') {
          expect(await login(original)).toMatchObject({
            outcome: 'authenticated',
            user: { id: registration.userId },
            verification: { required: false },
          });
        }
        const linkedId = await native(false, email, true);
        expect(linkedId).toBe(registration.userId);
        expect((await login(original)).outcome).toBe('invalid_credentials');
        const recovery = await requestPasswordRecovery(database, policy, {
          ...command(),
          operation: 'forgot-password',
          payload: { email },
        });
        if (recovery.outcome !== 'accepted' || !recovery.mailPlan) {
          throw new Error('Missing recovery plan');
        }
        expect((await login(original)).outcome).toBe('invalid_credentials');
        const password = 'password-after-inbox-reset';
        expect(
          await consumePasswordRecovery(database, policy, {
            ...command(),
            operation: 'reset-password',
            payload: { email, password, confirmPassword: password, token: recovery.mailPlan.token },
          }),
        ).toMatchObject({ outcome: 'reset' });
        expect((await login(original)).outcome).toBe('invalid_credentials');
        expect(await login(password)).toMatchObject({
          outcome: 'authenticated',
          user: { id: linkedId },
          verification: { verified: true },
        });
      },
      30000,
    );
  }

  it('links only a verified address, records proof, and leaves the existing profile intact', async () => {
    const database = environment.database;
    await database.insert(users).values({ id: userId, email, name: 'Original', emailVerified: new Date() });
    if (!legacy) {
      await enforce(writer);
    }
    expect(await native(legacy, email, false)).toBeNull();
    expect(await accountEmailProof(database, userId, email)).toBeNull();
    expect(await native(legacy, email.toUpperCase(), true)).toBe(userId);
    expect(await accountEmailProof(database, userId, email)).toMatchObject({ source: 'google', email });
    expect(await database.select().from(users)).toMatchObject([{ id: userId, email, name: 'Original' }]);
    if (writer === 'better-auth') {
      expect(await database.select().from(authAccount)).toMatchObject([{ accountId: subject, userId }]);
    }
  });

  it('web proves the matching address without creating a new user or changing its name', async () => {
    const database = environment.database;
    await database.insert(users).values({ id: userId, email, name: 'Original' });
    if (!legacy) {
      await enforce(writer);
    }
    expect(await web(legacy, email, false)).toMatchObject({ outcome: 'denied' });
    expect(await web(legacy, email.toUpperCase(), true)).toMatchObject({
      outcome: 'resolved',
      createdUser: false,
      user: { id: userId, email, name: 'Original', emailVerified: expect.any(String) },
    });
    expect(await accountEmailProof(database, userId, email)).toMatchObject({ source: 'apple' });
  });

  it('an existing provider subject still signs in without a matching email and cannot verify another address', async () => {
    const database = environment.database;
    if (!legacy) {
      await enforce(writer);
    }
    const created = await web(legacy, email, true);
    if (created.outcome !== 'resolved') {
      throw new Error('Expected provider account creation');
    }
    expect(created.createdUser).toBe(true);
    const id = created.user.id;
    expect(await accountEmailProof(database, id, email)).toMatchObject({ source: 'apple' });
    // Simulate an older linked account whose present address lacks proof.
    await database.delete(accountEmailProofs).where(eq(accountEmailProofs.userId, id));
    for (const address of [null, 'another@example.test']) {
      expect(await web(legacy, address, address !== null)).toMatchObject({
        outcome: 'resolved',
        createdUser: false,
        user: { id, email },
      });
      expect(await accountEmailProof(database, id, email)).toBeNull();
    }
    expect(await web(legacy, email, true)).toMatchObject({ outcome: 'resolved', user: { id, email } });
    expect(await accountEmailProof(database, id, email)).toMatchObject({ source: 'apple' });
  });

  it('refuses ambiguous matches, even with one exact spelling', async () => {
    const database = environment.database;
    await database.insert(users).values([
      { id: userId, email },
      { id: randomUUID(), email: email.toUpperCase() },
    ]);
    if (!legacy) {
      await enforce(writer);
    }
    expect(await native(legacy, email, true)).toBeNull();
    expect(await web(legacy, email, true)).toMatchObject({ outcome: 'denied' });
    expect(await database.select().from(accounts)).toHaveLength(0);
    expect(await database.select().from(accountEmailProofs)).toHaveLength(0);
  });
});
