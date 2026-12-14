import {
  useRegistrationFixture,
  dropNextReply,
  effects,
  copyName,
  environment,
  nativeDatabase,
  barrier,
  bounded,
  waitForLock,
  publicRequest,
  registration,
  privateCommand,
  registered,
  verify,
  storedReceipt,
  nativeRegister,
} from './registration-fixture';
import { registrationConcurrencyCases } from './registration-concurrency';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { getRounds } from 'bcryptjs';
import { describe, expect, it, vi } from 'vite-plus/test';
import { qualifyCredentialWriter } from '@boardsesh/db/credential-writer-acl';
import {
  authEmailVerificationState,
  authEmailVerificationTokens,
  authSubjectCutoffs,
  mobileRefreshTokens,
  userCredentials,
  users,
  verificationTokens,
} from '@boardsesh/db/schema/auth';
import {
  captureRegistrationContext,
  insertPreEnforcementPasswordIdentity,
} from '../../backend/src/auth/current-store/registration-context';
import { handleCurrentStoreWebAuth } from '../../backend/src/handlers/current-store-web-auth';
import { POST as registerPublic } from '../app/api/auth/register/route';
import { POST as resendPublic } from '../app/api/auth/resend-verification/route';
import { GET as oldVerifyPublic } from './fixtures/registration-old-reader';

describe('default registration family on the qualified credential LOGIN', () => {
  useRegistrationFixture();

  it('qualifies current main exactly and refuses direct partner grants or users-shape drift', async () => {
    const qualify = () =>
      qualifyCredentialWriter(environment.writer, {
        expectedRole: 'boardsesh_identity_writer',
        expectedDatabase: copyName,
        contract: 'private-registration-v1',
      });
    expect((await qualify()).contract).toBe('private-registration-v1');
    await environment.owner`GRANT EXECUTE ON FUNCTION public.partner_revoke_user(text) TO boardsesh_identity_writer`;
    await expect(qualify()).rejects.toThrow('CREDENTIAL_WRITER_UNREVIEWED_ROUTINE_PATH');
    await environment.owner`REVOKE EXECUTE ON FUNCTION public.partner_revoke_user(text) FROM boardsesh_identity_writer`;
    await environment.owner`GRANT DELETE ON public.oauth_grants TO boardsesh_identity_writer`;
    await expect(qualify()).rejects.toThrow('CREDENTIAL_WRITER_EXCESS_RELATION_GRANT');
    await environment.resetGrants();
    await environment.owner`CREATE INDEX owned_registration_users_drift ON public.users(email)`;
    await expect(qualify()).rejects.toThrow('CREDENTIAL_WRITER_UNREVIEWED_RELATION_SHAPE');
    await environment.owner`DROP INDEX public.owned_registration_users_drift`;
    await expect(qualify()).resolves.toMatchObject({ contract: 'private-registration-v1' });
  });

  it('runs the actual default public routes with no web SQL and only private mailbox capability', async () => {
    const response = await registerPublic(publicRequest('/api/auth/register', registration('MiXeD+tag@Example.test')));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      message: 'Account created. Please check your email to verify your account.',
      requiresVerification: true,
      emailSent: true,
    });
    expect(response.headers.getSetCookie()).toEqual([]);
    const [recipient, token] = effects.mail.mock.calls[0] as [string, string];
    expect(recipient).toBe('mixed+tag@example.test');
    const receipt = await storedReceipt(token);
    const [credential] = await environment.ownerDatabase
      .select()
      .from(userCredentials)
      .where(eq(userCredentials.userId, receipt.userId));
    expect(getRounds(credential.passwordHash)).toBe(12);
    const verified = await verify(token);
    expect(verified.headers.get('Location')).toContain('/auth/login?verified=true');
    expect(verified.headers.getSetCookie()).toEqual([]);
    expect((await storedReceipt(token)).consumedAt).not.toBeNull();
    expect(effects.sql).not.toHaveBeenCalled();
  });

  it('shows an old default reader retaining ev1 and the capable reader consuming the same proof', async () => {
    const created = await registered();
    const oldResponse = await oldVerifyPublic(publicRequest(`/api/auth/verify-email?token=${created.mailPlan.token}`));
    expect(oldResponse.status).toBe(503);
    expect((await storedReceipt(created.mailPlan.token)).consumedAt).toBeNull();
    expect((await verify(created.mailPlan.token)).headers.get('Location')).toContain('verified=true');
    expect(effects.sql).not.toHaveBeenCalled();
    expect(effects.mail).not.toHaveBeenCalled();
  });

  registrationConcurrencyCases();

  it('consumes once, supersedes on resend, and preserves an existing verification timestamp', async () => {
    const created = await registered('resend@example.test');
    const resend = await privateCommand('resend-verification', { email: 'RESEND@example.test' });
    const reply = resend.body as unknown as { mailPlan: { token: string } };
    expect((await storedReceipt(created.mailPlan.token)).supersededAt).not.toBeNull();
    expect((await verify(created.mailPlan.token)).headers.get('Location')).toContain('InvalidToken');
    const [first, second] = await Promise.all([verify(reply.mailPlan.token), verify(reply.mailPlan.token)]);
    expect(
      [first, second].filter((response) => response.headers.get('Location')?.includes('verified=true')),
    ).toHaveLength(1);
    const verifiedAt = new Date('2026-01-02T03:04:05Z');
    const another = await registered('timestamp@example.test');
    await environment.ownerDatabase
      .update(users)
      .set({ emailVerified: verifiedAt })
      .where(eq(users.id, another.userId));
    expect((await verify(another.mailPlan.token)).headers.get('Location')).toContain('verified=true');
    const [user] = await environment.ownerDatabase.select().from(users).where(eq(users.id, another.userId));
    expect(user.emailVerified).toEqual(verifiedAt);
  });

  it('rolls back user, receipt, purpose generation and transport nonce on final verification failure', async () => {
    const created = await registered();
    const before = await storedReceipt(created.mailPlan.token);
    const nonceCount = (await environment.ownerDatabase.select().from(verificationTokens)).length;
    await environment.owner`ALTER TABLE public.users ADD CONSTRAINT owned_registration_verify_failure CHECK ("emailVerified" IS NULL) NOT VALID`;
    try {
      expect((await verify(created.mailPlan.token)).status).toBe(503);
    } finally {
      await environment.owner`ALTER TABLE public.users DROP CONSTRAINT owned_registration_verify_failure`;
    }
    expect((await storedReceipt(created.mailPlan.token)).consumedAt).toBeNull();
    const [state] = await environment.ownerDatabase
      .select()
      .from(authEmailVerificationState)
      .where(eq(authEmailVerificationState.userId, created.userId));
    expect(state.generation).toBe(before.issuanceGeneration);
    expect((await environment.ownerDatabase.select().from(verificationTokens)).length).toBe(nonceCount);
    expect((await verify(created.mailPlan.token)).headers.get('Location')).toContain('verified=true');
  });

  it('rolls back native identity and UID receipt when refresh persistence fails', async () => {
    await environment.owner`ALTER TABLE public.mobile_refresh_tokens ADD CONSTRAINT owned_registration_refresh_failure CHECK (false) NOT VALID`;
    try {
      expect((await nativeRegister('native-failure@example.test')).status).toBe(503);
    } finally {
      await environment.owner`ALTER TABLE public.mobile_refresh_tokens DROP CONSTRAINT owned_registration_refresh_failure`;
    }
    expect(await environment.ownerDatabase.select().from(users)).toHaveLength(0);
    expect(await environment.ownerDatabase.select().from(userCredentials)).toHaveLength(0);
    expect(await environment.ownerDatabase.select().from(authEmailVerificationTokens)).toHaveLength(0);
    expect(await environment.ownerDatabase.select().from(authEmailVerificationState)).toHaveLength(0);
    expect(await environment.ownerDatabase.select().from(mobileRefreshTokens)).toHaveLength(0);
  });

  it('retains a committed account on SMTP failure and never retries an unknown reply', async () => {
    effects.mail.mockRejectedValueOnce(new Error('private synthetic mail failure'));
    const failure = await registerPublic(publicRequest('/api/auth/register', registration()));
    expect(failure.status).toBe(201);
    expect(await failure.json()).toMatchObject({ requiresVerification: true, emailSent: false });
    const email = 'lost-reply@example.test';
    dropNextReply();
    const lost = await registerPublic(publicRequest('/api/auth/register', registration(email)));
    expect(lost.status).toBe(503);
    expect(await environment.ownerDatabase.select().from(users).where(eq(users.email, email))).toHaveLength(1);
    expect(effects.mail).toHaveBeenCalledTimes(1);
    expect(effects.sql).not.toHaveBeenCalled();
  });

  it('retains default resend SMTP status and its 1500ms floor', async () => {
    await registered('smtp-resend@example.test');
    effects.mail.mockRejectedValueOnce(new Error('private synthetic SMTP failure'));
    const started = Date.now();
    const response = await resendPublic(
      publicRequest('/api/auth/resend-verification', { email: 'smtp-resend@example.test' }),
    );
    expect(response.status).toBe(500);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1490);
    expect(await response.json()).toEqual({ error: 'Failed to send verification email' });
  });

  it('shows why an unfenced old writer remains a gate, then proves its restricted LOGIN fails', async () => {
    await environment.owner`GRANT USAGE ON SCHEMA public TO boardsesh_retired_runtime`;
    await environment.owner`GRANT INSERT ON public.users TO boardsesh_retired_runtime`;
    const inserted = barrier();
    const release = barrier();
    const writing = nativeDatabase.transaction(async (transaction) => {
      const context = await captureRegistrationContext(transaction);
      await insertPreEnforcementPasswordIdentity(
        transaction,
        context,
        'unfenced@example.test',
        { email: 'unfenced@example.test', passwordHash: 'owned-unissued-hash' },
        false,
      );
      inserted.resolve();
      await release.promise;
    });
    try {
      await bounded(inserted.promise);
      await environment.legacy`INSERT INTO public.users(id,email) VALUES (${randomUUID()},'UNFENCED@example.test')`;
    } finally {
      release.resolve();
      await writing;
    }
    expect(await environment.ownerDatabase.select().from(users)).toHaveLength(2);
    await environment.owner`REVOKE INSERT ON public.users FROM boardsesh_retired_runtime`;
    await expect(
      environment.legacy`INSERT INTO public.users(id,email) VALUES (${randomUUID()},'blocked@example.test')`,
    ).rejects.toMatchObject({ code: '42501' });
  });
  it.each(['resend-first', 'consume-first'])('serializes resend/consume on the UID row, order=%s', async (order) => {
    const created = await registered('ordered@example.test');
    const held = barrier();
    const release = barrier();
    const holder = nativeDatabase.transaction(async (transaction) => {
      await transaction.select().from(users).where(eq(users.id, created.userId)).for('update');
      held.resolve();
      await release.promise;
    });
    await bounded(held.promise);
    const resend = () => privateCommand('resend-verification', { email: 'ordered@example.test' });
    const consume = () => verify(created.mailPlan.token);
    const first = order === 'resend-first' ? resend() : consume();
    let second: ReturnType<typeof resend> | ReturnType<typeof consume> | undefined;
    try {
      await waitForLock('boardsesh-credential-writer');
      second = order === 'resend-first' ? consume() : resend();
    } finally {
      release.resolve();
      await holder;
    }
    const results = await Promise.all([first, second!]);
    const consumeResponse = results[order === 'resend-first' ? 1 : 0] as Response;
    expect(consumeResponse.headers.get('Location')).toContain(
      order === 'resend-first' ? 'InvalidToken' : 'verified=true',
    );
    const resendResponse = results[order === 'resend-first' ? 0 : 1] as Awaited<ReturnType<typeof resend>>;
    expect(resendResponse.response.status).toBe(200);
    expect('mailPlan' in resendResponse.body).toBe(order === 'resend-first');
  });

  it('checks the actual clock after a UID-row wait crosses the exact deadline', async () => {
    const created = await registered();
    const deadline = new Date(Date.now() + 1000);
    await environment.ownerDatabase
      .update(authEmailVerificationTokens)
      .set({ issuedAt: new Date(deadline.getTime() - 60_000), expiresAt: deadline })
      .where(eq(authEmailVerificationTokens.userId, created.userId));
    const held = barrier();
    const release = barrier();
    const holder = nativeDatabase.transaction(async (transaction) => {
      await transaction.select().from(users).where(eq(users.id, created.userId)).for('update');
      held.resolve();
      await release.promise;
    });
    await bounded(held.promise);
    const pending = verify(created.mailPlan.token);
    try {
      await waitForLock('boardsesh-credential-writer');
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline.getTime() - Date.now() + 25)));
    } finally {
      release.resolve();
      await holder;
    }
    expect((await pending).headers.get('Location')).toContain('TokenExpired');
    expect((await storedReceipt(created.mailPlan.token)).consumedAt).toBeNull();
  });

  it.each(['generation', 'deleted-user'])('denies a receipt whose bound subject changed: %s', async (mutation) => {
    const created = await registered();
    if (mutation === 'generation') {
      await environment.ownerDatabase
        .insert(authSubjectCutoffs)
        .values({ userId: created.userId, generation: 1, revokedThrough: new Date(), lastOperationId: randomUUID() });
    } else {
      await environment.ownerDatabase.delete(users).where(eq(users.id, created.userId));
    }
    expect((await verify(created.mailPlan.token)).headers.get('Location')).toContain('InvalidToken');
    expect((await storedReceipt(created.mailPlan.token)).consumedAt).toBeNull();
  });

  it.each([
    {
      name: 'exact mixed-case owner',
      emails: ['Stored+tag@Example.test'],
      linkEmail: 'Stored+tag@Example.test',
      expected: 'verified=true',
    },
    {
      name: 'exact member beside a case sibling',
      emails: ['Stored+tag@Example.test', 'stored+tag@example.test'],
      linkEmail: 'Stored+tag@Example.test',
      expected: 'verified=true',
    },
    {
      name: 'deleted exact owner does not become its sibling',
      emails: ['stored+tag@example.test'],
      linkEmail: 'Stored+tag@Example.test',
      expected: 'InvalidToken',
    },
    {
      name: 'duplicate exact rows',
      emails: ['Stored+tag@Example.test', 'Stored+tag@Example.test'],
      linkEmail: 'Stored+tag@Example.test',
      expected: 'InvalidToken',
    },
    {
      name: 'ambiguous differently capitalized rows',
      emails: ['Stored+tag@Example.test', 'STORED+tag@example.test'],
      linkEmail: 'stored+tag@example.test',
      expected: 'InvalidToken',
    },
    { name: 'orphan', emails: [], linkEmail: 'orphan@example.test', expected: 'InvalidToken' },
    {
      name: 'new account after old issuance',
      emails: ['new@example.test'],
      linkEmail: 'new@example.test',
      expected: 'InvalidToken',
      future: true,
    },
  ])('preserves explicit legacy compatibility: $name', async ({ emails, linkEmail, expected, future }) => {
    const token = randomUUID();
    for (const email of emails) {
      await environment.ownerDatabase.insert(users).values({
        id: randomUUID(),
        email,
        createdAt: future ? new Date(Date.now() + 120_000) : new Date('2020-01-01T00:00:00Z'),
      });
    }
    await environment.ownerDatabase
      .insert(verificationTokens)
      .values({ identifier: linkEmail, token, expires: new Date(Date.now() + 24 * 60 * 60 * 1000) });
    const response = await verify(token, encodeURIComponent(linkEmail));
    expect(response.headers.get('Location')).toContain(expected);
    const verified = (await environment.ownerDatabase.select().from(users)).filter((user) => user.emailVerified);
    expect(verified).toHaveLength(expected === 'verified=true' ? 1 : 0);
    if (verified.length) {
      expect(verified[0].email).toBe(linkEmail);
    }
    if (emails.length === 0) {
      expect(
        await environment.ownerDatabase.select().from(verificationTokens).where(eq(verificationTokens.token, token)),
      ).toHaveLength(0);
    }
  });

  it('consumes one legacy row once without inventing UID provenance', async () => {
    const email = 'legacy-once@example.test';
    const token = randomUUID();
    const userId = randomUUID();
    await environment.ownerDatabase
      .insert(users)
      .values({ id: userId, email, createdAt: new Date('2020-01-01T00:00:00Z') });
    await environment.ownerDatabase
      .insert(verificationTokens)
      .values({ identifier: email, token, expires: new Date(Date.now() + 24 * 60 * 60 * 1000) });
    const responses = await Promise.all([verify(token, email), verify(token, email)]);
    expect(responses.filter((response) => response.headers.get('Location')?.includes('verified=true'))).toHaveLength(1);
    expect(await environment.ownerDatabase.select().from(authEmailVerificationTokens)).toHaveLength(0);
    expect(await environment.ownerDatabase.select().from(authEmailVerificationState)).toHaveLength(0);
  });

  it('returns unavailable to the new web when an old backend has only the released routes', async () => {
    const old = createServer((request, response) => {
      void handleCurrentStoreWebAuth(request, response);
    });
    await new Promise<void>((resolve) => old.listen(0, '127.0.0.1', resolve));
    const address = old.address();
    if (!address || typeof address === 'string') {
      throw new Error('Owned old backend binding failed');
    }
    vi.stubEnv('CURRENT_STORE_AUTH_BACKEND_ORIGIN', `http://127.0.0.1:${address.port}`);
    try {
      expect((await registerPublic(publicRequest('/api/auth/register', registration()))).status).toBe(503);
      expect(effects.sql).not.toHaveBeenCalled();
      expect(effects.mail).not.toHaveBeenCalled();
      expect(await environment.ownerDatabase.select().from(users)).toHaveLength(0);
    } finally {
      old.closeAllConnections();
      await new Promise<void>((resolve) => old.close(() => resolve()));
    }
  });
});
