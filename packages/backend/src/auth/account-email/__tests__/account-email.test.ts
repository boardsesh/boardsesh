import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { hash } from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vite-plus/test';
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
import {
  handleNativeAuthRegister,
  handleNativeAuthCredentials,
  __resetNativeAuthStateForTests,
} from '../../../handlers/native-auth';
import { WEB_VERIFICATION_DELIVERY_PATH } from '@boardsesh/auth-protocol/account-email-client';
import { accountEmailEndpoints } from '../../../handlers/account-email';
import * as limits from '../../../utils/redis-rate-limiter';
import { RateLimitError } from '../../../utils/rate-limiter';
import { accountEmailSettings, issueAccountEmail, confirmAccountEmail } from '../requests';

const mail = vi.hoisted(() => vi.fn<(notice: AccountEmailNotice) => Promise<void>>());
vi.mock('@boardsesh/email', async (importActual) => ({
  ...(await importActual<typeof import('@boardsesh/email')>()),
  sendAccountEmail: mail,
}));
const password = 'chalkbag-password';
const address = () => randomUUID() + '@example.com';
let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/auth/native/register') {
      void handleNativeAuthRegister(request, response);
    } else if (request.url === '/auth/native/credentials') {
      void handleNativeAuthCredentials(request, response);
    } else {
      const endpoint = accountEmailEndpoints.find(([path]) => path === request.url);
      if (endpoint) {
        void endpoint[1](request, response);
      } else {
        response.writeHead(404).end();
      }
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') {
    throw new Error('No test server');
  }
  base = 'http://127.0.0.1:' + bound.port;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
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

async function post(body: Record<string, unknown>, path = '/auth/account-email', bearer?: string) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json();
  return { code: res.status, body: json };
}

function tokenFrom(notice?: AccountEmailNotice) {
  if (!notice || notice.purpose === 'alert') {
    throw new Error('Expected confirmation');
  }
  return notice.token;
}

async function fixture(verified = false) {
  const id = randomUUID();
  const email = address();
  const passwordHash = await hash(password, 4);
  const [user] = await db.insert(users).values({ id, email, emailVerified: new Date() }).returning();
  await db.insert(userCredentials).values({ userId: id, passwordHash });
  if (verified) {
    await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'google'));
  }
  const change = (newEmail = address(), actorId?: string) =>
    issueAccountEmail(db, {
      purpose: 'change',
      email,
      locale: 'en',
      newEmail,
      actorId,
      password: { userId: id, generation: 0, createdAt: user.createdAt, passwordHash },
    });
  return { id, email, change };
}

describe('account email ownership', () => {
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
    await db.insert(verificationTokens).values(
      [email, 'password-reset:' + email].map((identifier) => ({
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
      await db
        .select()
        .from(verificationTokens)
        .where(eq(verificationTokens.identifier, 'password-reset:' + email)),
    ).toHaveLength(0);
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
    expect(await settings({ ...start, password: 'wrong' })).toEqual({ status: 'invalid' });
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
    expect(message.text).toContain('https://www.boardsesh.com/auth/confirm-email#token=' + token);
    expect(message.subject).toContain('Confirme');
    expect(message.html).not.toContain('?token');
  });
});
