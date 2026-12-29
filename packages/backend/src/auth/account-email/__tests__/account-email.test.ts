import { randomUUID } from 'node:crypto';
import { hash } from 'bcryptjs';
import { eq, inArray } from 'drizzle-orm';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { accountEmailProof, recordAccountEmailProof } from '@boardsesh/db/queries/account-email';
import {
  accountEmailRequests,
  mobileRefreshTokens,
  users,
  userCredentials,
  verificationTokens,
} from '@boardsesh/db/schema/auth';
import { accountEmailMessage, type AccountEmailNotice } from '@boardsesh/email';
import { db } from '../../../db/client';
import { __resetNativeAuthStateForTests } from '../../../handlers/native-auth';
import { WEB_VERIFICATION_DELIVERY_PATH } from '@boardsesh/auth-protocol/account-email-client';
import { address, fixture, optionalLogin, password, post } from './account-email-fixtures';
import * as limits from '../../../utils/redis-rate-limiter';
import { RateLimitError } from '../../../utils/rate-limiter';
import {
  accountEmailSettings,
  accountEmailVerificationStatus,
  issueAccountEmail,
  confirmAccountEmail,
} from '../requests';
import { claimLegacyLink } from '../../current-store/command-context';

const mail = vi.hoisted(() => vi.fn<(notice: AccountEmailNotice) => Promise<void>>());
vi.mock('@boardsesh/email', async (importActual) => ({
  ...(await importActual<typeof import('@boardsesh/email')>()),
  sendAccountEmail: mail,
}));
beforeEach(() => {
  __resetNativeAuthStateForTests();
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
  vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'false');
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-for-email-proof-' + randomUUID());
  mail.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function tokenFrom(notice?: AccountEmailNotice) {
  if (!notice || notice.purpose === 'alert') {
    throw new Error('Expected confirmation');
  }
  return notice.token;
}

describe('account email ownership', () => {
  it('lets the signed-in owner verify before enforcement and reuses the proof after activation', async () => {
    const { id, email, request } = await optionalLogin();
    const status = { action: 'verification-status' };
    const send = { action: 'verify-current', email, locale: 'es' };
    expect((await request(status)).body).toEqual({ status: 'idle', email, hasPassword: true });
    expect((await request({ action: 'status' })).body).toEqual({ status: 'disabled' });
    expect((await post({ action: 'resend', email })).body).toEqual({ status: 'disabled' });
    expect(mail).not.toHaveBeenCalled();
    expect((await request(send)).body).toEqual({ status: 'sent' });
    expect(mail.mock.calls[0][0]).toMatchObject({ purpose: 'verify', recipient: email, locale: 'es' });
    expect(await accountEmailProof(db, id, email)).toBeNull();
    const token = tokenFrom(mail.mock.calls[0][0]);
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
    expect((await request(status)).body).toEqual({ status: 'confirmed', email });
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    expect((await request(send)).body).toEqual({ status: 'confirmed' });
    expect((await request(status)).body).toEqual({ status: 'confirmed', email });
    expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(200);
    expect(mail).toHaveBeenCalledOnce();
  });

  it('lets an unverified owner confirm only the replacement inbox before enforcement', async () => {
    const { id, email, request } = await optionalLogin();
    const newEmail = address();
    const change = { action: 'change', email, password, newEmail, locale: 'it' };
    const status = { action: 'verification-status' };
    const current = { status: 'idle', email, hasPassword: true };
    expect((await request(change)).body).toEqual({ status: 'sent' });
    expect(mail.mock.calls[0][0]).toMatchObject({ purpose: 'change', recipient: newEmail, locale: 'it' });
    expect((await request(status)).body).toEqual({ ...current, pendingEmail: newEmail });
    expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(200);
    expect((await request({ action: 'cancel' })).body).toEqual({ status: 'cancelled' });
    const cancelled = tokenFrom(mail.mock.calls[0][0]);
    expect((await post({ action: 'confirm', token: cancelled })).body).toEqual({ status: 'invalid' });
    expect((await request(status)).body).toEqual(current);
    expect((await request(change)).body).toEqual({ status: 'sent' });
    const token = tokenFrom(mail.mock.calls[1][0]);
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
    expect((await request(status)).body).toEqual({ status: 'confirmed', email: newEmail });
    expect(await accountEmailProof(db, id, newEmail)).toMatchObject({ source: 'change' });
    expect((await request({ ...change, email: newEmail, newEmail: address() })).body).toEqual({ status: 'invalid' });
    expect(mail).toHaveBeenCalledTimes(2);
    expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(401);
    expect(await post({ email: newEmail, password }, '/auth/native/credentials')).toMatchObject({
      code: 200,
      body: { userId: id },
    });
  });

  it('requires a live matching session and the current password for voluntary changes', async () => {
    const { email, request } = await optionalLogin();
    const other = await fixture();
    const change = { action: 'change', email, password, newEmail: address() };
    expect((await post(change)).code).toBe(401);
    expect((await post(change, '/auth/account-email', 'expired')).code).toBe(401);
    expect((await request({ ...change, password: 'wrong' })).body).toEqual({ status: 'invalid' });
    const limiter = vi.spyOn(limits, 'checkRateLimitRedis');
    try {
      expect((await request({ ...change, email: other.email })).body).toEqual({ status: 'invalid' });
      expect(limiter.mock.calls.map(([, operation]) => operation)).toEqual(['account-email']);
    } finally {
      limiter.mockRestore();
    }
    expect((await request({ ...change, newEmail: other.email })).body).toEqual({ status: 'conflict' });
    const [user] = await db.insert(users).values({ email: address() }).returning();
    expect(await accountEmailVerificationStatus(db, user.id)).toEqual({
      status: 'idle',
      email: user.email,
      hasPassword: false,
    });
    for (const mode of ['legacy', 'drain']) {
      vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', mode);
      expect((await request(change)).body).toEqual({ status: 'disabled' });
    }
    expect(mail).not.toHaveBeenCalled();
  });

  it('rechecks voluntary eligibility if the old inbox is verified during a change', async () => {
    const { id, email, request } = await optionalLogin();
    const limiter = vi.spyOn(limits, 'checkRateLimitRedis').mockImplementation(async (_, operation) => {
      if (operation === 'account-email-change') {
        await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'confirmation'));
      }
    });
    try {
      const change = { action: 'change', email, password, newEmail: address() };
      expect((await request(change)).body).toEqual({ status: 'invalid' });
      expect((await request({ action: 'verification-status' })).body).toEqual({ status: 'confirmed', email });
      expect(mail).not.toHaveBeenCalled();
    } finally {
      limiter.mockRestore();
    }
  });

  it('requires a live session and only sends in optional and required modes', async () => {
    const { email, request } = await optionalLogin();
    for (const payload of [{ action: 'verification-status' }, { action: 'verify-current', email }]) {
      for (const mode of ['optional', 'required']) {
        vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', mode);
        expect((await post(payload)).code).toBe(401);
        expect((await post(payload, '/auth/account-email', 'expired')).code).toBe(401);
      }
      for (const mode of ['legacy', 'drain']) {
        vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', mode);
        expect((await request(payload)).body).toEqual({ status: 'disabled' });
      }
    }
    expect(mail).not.toHaveBeenCalled();
  });

  it('rejects a different account, ambiguous ownership, and changes during the rate check', async () => {
    const { email, id, request } = await optionalLogin();
    const other = await fixture();
    const send = { action: 'verify-current', email };
    expect((await request({ ...send, email: other.email, userId: other.id })).body).toEqual({ status: 'invalid' });
    await db.insert(users).values({ email: email.toUpperCase() });
    expect((await request(send)).body).toEqual({ status: 'invalid' });
    const next = address();
    await db.update(users).set({ email: next }).where(eq(users.id, id));
    const limiter = vi.spyOn(limits, 'checkRateLimitRedis').mockImplementation(async (_, operation) => {
      if (operation === 'account-email-verify') {
        await db.update(users).set({ email: address() }).where(eq(users.id, id));
      }
    });
    try {
      expect((await request({ ...send, email: next })).body).toEqual({ status: 'invalid' });
      expect(limiter).toHaveBeenCalledWith(expect.any(String), 'account-email-verify', 5, 900_000);
      expect(await db.select().from(accountEmailRequests).where(eq(accountEmailRequests.userId, id))).toHaveLength(0);
      expect(mail).not.toHaveBeenCalled();
    } finally {
      limiter.mockRestore();
    }
  });

  it('reports failed delivery and keeps a first provider proof blocking the old password in optional mode', async () => {
    const { email, id, request } = await optionalLogin();
    const send = { action: 'verify-current', email };
    mail.mockRejectedValueOnce(new Error('SMTP unavailable'));
    expect(await request(send)).toEqual({ code: 503, body: { status: 'unavailable' } });
    await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'apple'));
    expect((await request(send)).body).toEqual({ status: 'confirmed' });
    expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(401);
    expect(mail).toHaveBeenCalledOnce();
  });

  it('shares the verification send limit across activation and keeps the latest successful link usable', async () => {
    const { email, request } = await optionalLogin();
    const send = { action: 'verify-current', email };
    for (let attempt = 0; attempt < 4; attempt++) {
      expect((await request(send)).body).toEqual({ status: 'sent' });
    }
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    expect((await request(send)).body).toEqual({ status: 'sent' });
    expect(await request(send)).toEqual({ code: 429, body: { status: 'rate_limited' } });
    expect(mail).toHaveBeenCalledTimes(5);
    const token = tokenFrom(mail.mock.calls[4][0]);
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
  });

  it.each(['climber@site.1', 'climber@example.invalid', 'x'.repeat(310) + '@example.com'])(
    'rejects an address that cannot receive a verification link before native registration',
    async (email) => {
      expect(await post({ email, password }, '/auth/native/register')).toMatchObject({ code: 400 });
      expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0);
      expect(mail).not.toHaveBeenCalled();
    },
  );

  it('requires a live bearer for settings and never treats a rejected bearer as an anonymous correction', async () => {
    const { email, id } = await fixture();
    const change = { action: 'change', email, newEmail: address(), password };
    for (const payload of [{ action: 'status' }, { action: 'cancel' }, change]) {
      expect(await post(payload, '/auth/account-email', 'expired')).toEqual({ code: 401, body: { status: 'invalid' } });
    }
    expect((await post({ action: 'status' })).code).toBe(401);
    expect(await accountEmailSettings(db, id, false)).toMatchObject({ status: 'idle' });
    expect(mail).not.toHaveBeenCalled();
  });

  it('applies visitor and inbox limits across the private web transport and rejects public visitor overrides', async () => {
    const secret = randomUUID();
    vi.stubEnv('CURRENT_STORE_AUTH_RPC_SECRET', secret);
    const { email } = await fixture();
    const command = { email, clientKey: '203.0.113.8', issuedAt: Date.now(), locale: 'de' };
    const limit = vi.spyOn(limits, 'checkRateLimitRedis').mockImplementation(async (key) => {
      if (key === command.clientKey) {
        throw new RateLimitError(60);
      }
    });
    try {
      const path = WEB_VERIFICATION_DELIVERY_PATH;
      expect((await post(command, path)).code).toBe(401);
      expect((await post({ ...command, issuedAt: 1 }, path, secret)).code).toBe(400);
      expect((await post({ ...command, action: 'change' }, path, secret)).code).toBe(400);
      expect(limit).not.toHaveBeenCalled();
      expect((await post(command, path, secret)).code).toBe(429);
      expect(mail).not.toHaveBeenCalled();
      const other = { ...command, clientKey: '203.0.113.9' };
      expect(await post(other, path, secret)).toEqual({ code: 200, body: { status: 'sent' } });
      expect(limit).toHaveBeenCalledWith(other.clientKey, 'account-email', 60, 60_000);
      expect(limit).toHaveBeenCalledWith(expect.any(String), 'account-email-verify', 5, 900_000);
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: email, locale: 'de' }),
        expect.any(String),
      );
      limit.mockClear();
      await post({ action: 'confirm', token: 'invalid', clientKey: other.clientKey });
      expect(limit).toHaveBeenCalledWith('127.0.0.1', 'account-email', 60, 60_000);
    } finally {
      limit.mockRestore();
    }
  });

  it('withholds both credential types on registration and sign-in until explicit confirmation', async () => {
    const email = address();
    const credentials = { email, password };
    const first = await post(credentials, '/auth/native/register');
    expect(first).toEqual({
      code: 403,
      body: { error: 'EmailVerificationRequired', code: 'EMAIL_VERIFICATION_REQUIRED', emailSent: true },
    });
    const [owner] = await db.select().from(users).where(eq(users.email, email));
    const previous = tokenFrom(mail.mock.calls[0]?.[0]);
    expect(await post(credentials, '/auth/native/credentials')).toEqual(first);
    expect(await db.select().from(mobileRefreshTokens).where(eq(mobileRefreshTokens.userId, owner.id))).toHaveLength(0);
    expect((await post({ action: 'confirm', token: previous })).body).toEqual({ status: 'invalid' });
    const token = tokenFrom(mail.mock.calls[1]?.[0]);
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
    const login = await post(credentials, '/auth/native/credentials');
    expect(login).toMatchObject({
      code: 200,
      body: { jwt: expect.any(String), refreshToken: expect.any(String), userId: owner.id },
    });
  }, 20000);

  it('automatically stamped accounts can correct the address before a session exists', async () => {
    const { id, email } = await fixture();
    const newEmail = address();
    expect((await post({ action: 'change', email, newEmail, password: 'wrong' })).body).toEqual({ status: 'invalid' });
    expect(mail).not.toHaveBeenCalled();
    expect((await post({ action: 'change', email, newEmail, password })).body).toEqual({ status: 'sent' });
    expect(await accountEmailSettings(db, id, false)).toMatchObject({
      email,
      status: 'pending',
      pendingEmail: newEmail,
    });
    const token = tokenFrom(mail.mock.calls[0]?.[0]);
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
    expect(await accountEmailProof(db, id, email)).toBeNull();
    expect(await accountEmailProof(db, id, newEmail)).toMatchObject({ source: 'change' });
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('requires the right session for a verified account and alerts only after committing', async () => {
    const { id, email, change } = await fixture(true);
    const newEmail = address();
    expect((await change(newEmail)).reply.status).toBe('invalid');
    expect((await change(newEmail, randomUUID())).reply.status).toBe('invalid');
    const result = await change(newEmail, id);
    const identifiers = [email, email.toUpperCase(), newEmail.toUpperCase(), ' ' + newEmail + ' '].flatMap(
      (address) => [address, 'password-reset:' + address],
    );
    await db.insert(verificationTokens).values(
      identifiers.map((identifier) => ({
        identifier,
        token: randomUUID(),
        expires: new Date(Date.now() + 10000),
      })),
    );
    const token = tokenFrom(result.notice);
    const winners = await Promise.all([confirmAccountEmail(db, token), confirmAccountEmail(db, token)]);
    expect(winners.map((item) => item.reply.status).sort()).toEqual(['confirmed', 'invalid']);
    expect(winners.filter((item) => item.notice).map((item) => item.notice)).toEqual([
      { purpose: 'alert', recipient: email, locale: 'en' },
    ]);
    expect(await accountEmailSettings(db, id, false)).toMatchObject({ email: newEmail, status: 'idle' });
    expect(
      await db.select().from(verificationTokens).where(inArray(verificationTokens.identifier, identifiers)),
    ).toHaveLength(0);
  });

  it('refuses a legacy link retired between initial lookup and the locked claim', async () => {
    const { email, id, change } = await fixture(true);
    const target = address();
    const request = await change(target, id);
    const links = await db
      .insert(verificationTokens)
      .values(
        [email, 'password-reset:' + target.toUpperCase()].map((identifier) => ({
          identifier,
          token: randomUUID(),
          expires: new Date(Date.now() + 60000),
        })),
      )
      .returning();
    expect((await confirmAccountEmail(db, tokenFrom(request.notice))).reply.status).toBe('confirmed');
    for (const { identifier, token, expires } of links) {
      const purpose = identifier.startsWith('password-reset:') ? 'password-reset' : 'email-verification';
      const claimed = await db.transaction((tx) =>
        claimLegacyLink(tx, { purpose, identifier, storedToken: token, expires }),
      );
      expect(claimed).toBe(false);
    }
  });

  it('uses a live token and fresh password to manage pending changes and keeps existing sessions usable', async () => {
    const { id, email } = await fixture(true);
    const login = (address: string) => post({ email: address, password }, '/auth/native/credentials');
    const { body } = await login(email);
    if (!body || typeof body !== 'object' || !('jwt' in body) || typeof body.jwt !== 'string') {
      throw new Error('No access token');
    }
    const settings = async (payload: Record<string, unknown>) =>
      (await post(payload, '/auth/account-email', body.jwt as string)).body;
    const newEmail = address();
    const start = { action: 'change', email, newEmail, password };
    expect(await settings({ action: 'status' })).toMatchObject({ status: 'idle', email, hasPassword: true });
    expect(await post({ ...start, password: 'wrong' }, '/auth/account-email', body.jwt)).toEqual({
      code: 200,
      body: { status: 'invalid' },
    });
    expect(await settings(start)).toEqual({ status: 'sent' });
    expect(await settings({ action: 'status' })).toMatchObject({ status: 'pending', email, pendingEmail: newEmail });
    expect((await login(newEmail)).code).toBe(401);
    expect((await login(email)).code).toBe(200);
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'drain');
    expect(await settings({ action: 'status' })).toMatchObject({
      status: 'pending',
      pendingEmail: newEmail,
      canResend: false,
    });
    expect(await settings({ action: 'cancel' })).toEqual({ status: 'cancelled' });
    expect(await settings({ action: 'status' })).toEqual({ status: 'disabled' });
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    const cancelled = tokenFrom(mail.mock.calls[0]?.[0]);
    expect((await post({ action: 'confirm', token: cancelled })).body).toEqual({ status: 'invalid' });
    expect(await settings(start)).toEqual({ status: 'sent' });
    const token = tokenFrom(mail.mock.calls[1]?.[0]);
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'drain');
    expect(await settings(start)).toEqual({ status: 'disabled' });
    expect((await post({ action: 'confirm', token })).body).toEqual({ status: 'confirmed' });
    expect(mail.mock.calls[2]?.[0]).toMatchObject({ purpose: 'alert', recipient: email });
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    expect(await settings({ action: 'status' })).toMatchObject({ status: 'idle', email: newEmail });
    expect((await login(email)).code).toBe(401);
    expect(await login(newEmail)).toMatchObject({ code: 200, body: { userId: id } });
  }, 20000);

  it('rejects expired, cancelled, superseded and newly occupied addresses', async () => {
    const { id, email, change } = await fixture();
    const original = tokenFrom((await change()).notice);
    const next = tokenFrom((await change()).notice);
    expect((await confirmAccountEmail(db, original)).reply.status).toBe('invalid');
    await accountEmailSettings(db, id, true);
    expect((await confirmAccountEmail(db, next)).reply.status).toBe('invalid');
    const expired = tokenFrom((await change()).notice);
    await db
      .update(accountEmailRequests)
      .set({ expiresAt: new Date(0) })
      .where(eq(accountEmailRequests.userId, id));
    expect((await confirmAccountEmail(db, expired)).reply.status).toBe('expired');
    const claimed = address();
    const collision = tokenFrom((await change(claimed)).notice);
    await db.insert(users).values({ email: claimed.toUpperCase() });
    expect((await confirmAccountEmail(db, collision)).reply.status).toBe('conflict');
    expect((await accountEmailSettings(db, id, false)).email).toBe(email);
  });

  it('closes the unverified shortcut after a password change or original inbox confirmation', async () => {
    const { id, email, change } = await fixture();
    const prior = tokenFrom((await change()).notice);
    const verify = tokenFrom((await issueAccountEmail(db, { purpose: 'verify', locale: 'fr', email })).notice);
    expect((await confirmAccountEmail(db, verify)).reply.status).toBe('confirmed');
    expect((await confirmAccountEmail(db, prior)).reply.status).toBe('invalid');
    const after = tokenFrom((await change(address(), id)).notice);
    await db
      .update(userCredentials)
      .set({ passwordHash: await hash('different-password', 4) })
      .where(eq(userCredentials.userId, id));
    expect((await confirmAccountEmail(db, after)).reply.status).toBe('invalid');
    expect((await accountEmailSettings(db, id, false)).email).toBe(email);
  });

  it.each(['google', 'apple'] as const)(
    'blocks an unproven password after %s verifies the address until reset',
    async (provider) => {
      const { email, id, change } = await fixture();
      const previous = tokenFrom((await change(address())).notice);
      await db.transaction((tx) => recordAccountEmailProof(tx, id, email, provider));
      await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'confirmation'));
      expect(await accountEmailSettings(db, id, false)).toMatchObject({ requiresPasswordReset: true });
      expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(401);
      expect((await change(address(), id)).reply.status).toBe('invalid');
      expect((await confirmAccountEmail(db, previous)).reply.status).toBe('invalid');
      expect(mail).not.toHaveBeenCalled();

      const replacement = 'fresh-inbox-password';
      const passwordHash = await hash(replacement, 4);
      await db.transaction(async (tx) => {
        await tx.update(userCredentials).set({ passwordHash }).where(eq(userCredentials.userId, id));
        await recordAccountEmailProof(tx, id, email, 'reset');
      });
      await db.transaction((tx) => recordAccountEmailProof(tx, id, email, provider));
      expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(401);
      expect((await post({ email, password: replacement }, '/auth/native/credentials')).code).toBe(200);
    },
  );

  it('keeps an already confirmed password usable when linking a verified provider', async () => {
    const { id, email } = await fixture(true);
    await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'apple'));
    expect((await post({ email, password }, '/auth/native/credentials')).code).toBe(200);
  });

  it('accepts no session or private account data on mail errors', async () => {
    const { email } = await fixture();
    mail.mockRejectedValueOnce(new Error('SMTP failure'));
    expect(await post({ email, password }, '/auth/native/credentials')).toEqual({
      code: 403,
      body: {
        code: 'EMAIL_VERIFICATION_REQUIRED',
        error: 'EmailVerificationRequired',
        emailSent: false,
      },
    });
    expect((await post({ action: 'status' })).body).toEqual({ status: 'invalid' });
    expect((await post({ action: 'resend', email: address() })).body).toEqual({ status: 'sent' });
  });

  it('keeps the one-use token out of query strings and sends localized links', () => {
    const token = randomUUID();
    const message = accountEmailMessage(
      { purpose: 'change', recipient: address(), token, locale: 'fr-FR' },
      'https://www.boardsesh.com',
    );
    expect(message.text).toContain('https://www.boardsesh.com/api/links/auth/confirm-email#token=' + token);
    expect(message.subject).toContain('Confirme');
    expect(message.html).toMatch(
      /style="font-family:[^"]*&quot;Segoe UI&quot;[^"]*;max-width:560px;margin:auto;padding:24px">/,
    );
    expect(message.html).not.toContain('?token');
  });
});
