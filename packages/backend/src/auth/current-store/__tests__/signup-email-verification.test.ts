import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { AUTH_PROTOCOL_VERSION, passwordReplySchema } from '@boardsesh/auth-protocol';
import { recordAccountEmailProof } from '@boardsesh/db/queries/account-email';
import { authEmailProjection, mobileRefreshTokens, users } from '@boardsesh/db/schema/auth';
import { handleNativeAuthRegister } from '../../../handlers/native-auth';
import * as delivery from '../../account-email/delivery';
import { createEnvironment } from '../../authority/__tests__/environment';
import { prepareProjectionUnderUsersTableLock } from '../email-reservations';
import { CURRENT_EMAIL_NORMALIZER_VERSION } from '../foundation-context';
import { authenticatePasswordBeforeEnforcement } from '../password-login-family';
import { registerBeforeEnforcement } from '../registration-family';
import { authenticateWebPassword, registerWebPassword } from '../web-password';
import { currentStoreWebPasswordSnapshot, webPasswordEmailDecision } from '../web-password-snapshot';

const policy = {
  expectedProjectionId: randomUUID(),
  expectedNormalizerVersion: CURRENT_EMAIL_NORMALIZER_VERSION,
  expectedWriterEpoch: 1,
  emailVerificationEnabled: false,
};
const password = 'first-signup-password';
const from = '2020-01-01T00:00:00.000Z';
const command = () =>
  ({ protocolVersion: AUTH_PROTOCOL_VERSION, requestId: randomUUID(), issuedAt: Date.now() }) as const;
let environment: Awaited<ReturnType<typeof createEnvironment>>;

beforeEach(() => {
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'optional');
  vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', from);
  vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'false');
  vi.stubEnv('CURRENT_STORE_WEB_CREDENTIAL_PROOF_MODE', 'required');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(['pre-enforcement', 'current-store', 'better-auth'] as const)('signup policy with %s', (writer) => {
  const preEnforcement = writer === 'pre-enforcement';
  beforeAll(async () => {
    environment = await createEnvironment();
    if (!preEnforcement) {
      await environment.database.transaction(async (transaction) => {
        await prepareProjectionUnderUsersTableLock(transaction, { projectionId: policy.expectedProjectionId });
        await transaction.update(authEmailProjection).set({ phase: 'enforced', writerAuthority: writer });
      });
    }
  });
  afterAll(async () => environment?.close());

  it('applies the cutoff to the stored creation instant and accepts only a matching proof', async () => {
    if (preEnforcement) {
      vi.stubEnv('AUTH_IDENTITY_MIRROR', 'off');
    }
    const { database } = environment;
    const email = randomUUID() + '@example.test';
    const registration = preEnforcement ? registerBeforeEnforcement : registerWebPassword;
    const registered = await registration(database, policy, {
      ...command(),
      operation: 'register',
      payload: { email, password },
    });
    if (registered.outcome !== 'created') {
      throw new Error('Expected a password registration');
    }
    expect(registered).toMatchObject({ requiresVerification: true, mailPlan: { recipient: email } });
    const [owner] = await database.select().from(users).where(eq(users.id, registered.userId));
    expect(owner.emailVerified).toBeNull();
    expect(owner.createdAt.toISOString()).toBe(registered.createdAt);
    const [{ version }] = await environment.client<
      { version: number }[]
    >`SELECT current_setting('server_version_num')::int AS version`;
    const login = async () => {
      // Local compose uses PG15. The pre-enforcement command needs PG17's
      // transaction_timeout, so on PG15 exercise its actual decision under lock.
      if (preEnforcement && version < 170000) {
        const verification = await database.transaction(async (transaction) => {
          await transaction.select({ id: users.id }).from(users).where(eq(users.id, owner.id)).for('key share');
          const [selected] = await currentStoreWebPasswordSnapshot(transaction, email);
          return webPasswordEmailDecision(transaction, selected, policy.emailVerificationEnabled);
        });
        return { verification };
      }
      const input = {
        ...command(),
        operation: 'password',
        credentialProofVersion: 1,
        payload: { email, password },
      } as const;
      const reply = preEnforcement
        ? await authenticatePasswordBeforeEnforcement(database, policy, input)
        : await authenticateWebPassword(database, policy, { ...input, webSession: {} });
      const authenticated = passwordReplySchema.parse(reply);
      expect(authenticated.outcome).toBe('authenticated');
      return authenticated;
    };
    // Same user, one millisecond on either side of the scheduled rollout.
    const created = owner.createdAt.getTime();
    vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', new Date(created + 1).toISOString());
    expect(await login()).toMatchObject({
      verification: { userId: owner.id, required: false, signupRequiredFrom: created + 1 },
    });
    vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', registered.createdAt);
    // Historical automatic verification timestamps cannot satisfy address proof.
    await database.update(users).set({ emailVerified: new Date() }).where(eq(users.id, owner.id));
    const pending = await login();
    expect(pending).toMatchObject({
      verification: {
        userId: owner.id,
        required: true,
        verified: false,
        policy: 'address-v1',
        signupRequiredFrom: created,
      },
    });
    expect(pending).not.toHaveProperty('webSession');
    await database.transaction((transaction) => recordAccountEmailProof(transaction, owner.id, email, 'confirmation'));
    const confirmed = await login();
    expect(confirmed).toMatchObject({ verification: { required: true, verified: true } });
    if (!preEnforcement) {
      expect(confirmed).toHaveProperty('webSession');
    }
  }, 20000);

  if (!preEnforcement) {
    it('withholds native registration credentials for an unverified new account', async () => {
      vi.stubEnv('CURRENT_STORE_NATIVE_REGISTRATION_MODE', 'reserved-staging');
      vi.stubEnv('CURRENT_STORE_AUTH_PROJECTION_ID', policy.expectedProjectionId);
      vi.stubEnv('CURRENT_STORE_AUTH_WRITER_EPOCH', String(policy.expectedWriterEpoch));
      const send = vi.spyOn(delivery, 'sendSignInVerification').mockResolvedValue(true);
      const { database } = environment;
      const email = randomUUID() + '@example.test';
      const server = createServer((request, response) => {
        void handleNativeAuthRegister(request, response, database);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const bound = server.address();
        if (!bound || typeof bound === 'string') {
          throw new Error('Missing test listener');
        }
        const response = await fetch(`http://127.0.0.1:${bound.port}/auth/native/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept-Language': 'en' },
          body: JSON.stringify({ email, password, createdAt: '2000-01-01T00:00:00Z' }),
        });
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
          error: 'EmailVerificationRequired',
          code: 'EMAIL_VERIFICATION_REQUIRED',
          emailSent: true,
        });
        const [owner] = await database.select().from(users).where(eq(users.email, email));
        expect(owner.emailVerified).toBeNull();
        expect(send).toHaveBeenCalledWith(database, email, 'en', owner.id);
        expect(
          await database.select().from(mobileRefreshTokens).where(eq(mobileRefreshTokens.userId, owner.id)),
        ).toHaveLength(0);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  }
});
