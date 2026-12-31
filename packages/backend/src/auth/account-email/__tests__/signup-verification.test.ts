import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { accountEmailProof, recordAccountEmailProof } from '@boardsesh/db/queries/account-email';
import { mobileRefreshTokens, users } from '@boardsesh/db/schema/auth';
import type { AccountEmailNotice } from '@boardsesh/email';
import { WEB_VERIFICATION_DELIVERY_PATH } from '@boardsesh/auth-protocol/account-email-client';
import { db } from '../../../db/client';
import { __resetNativeAuthStateForTests } from '../../../handlers/native-auth';
import * as limits from '../../../utils/redis-rate-limiter';
import { allowVerificationResend, limitAccountEmail } from '../delivery';
import { address, fixture, password, post } from './account-email-fixtures';

const mail = vi.hoisted(() => vi.fn<(notice: AccountEmailNotice) => Promise<void>>());
vi.mock('@boardsesh/email', async (importActual) => ({
  ...(await importActual<typeof import('@boardsesh/email')>()),
  sendAccountEmail: mail,
}));

const cutoff = new Date('2025-01-01T00:00:00Z');
const blocked = {
  code: 403,
  body: { error: 'EmailVerificationRequired', code: 'EMAIL_VERIFICATION_REQUIRED', emailSent: true },
};
const login = (email: string) => post({ email, password }, '/auth/native/credentials');
const change = (email: string, newEmail: string) => ({ action: 'change', email, newEmail, password });

function confirm(index: number) {
  const notice = mail.mock.calls[index]?.[0];
  if (!notice || notice.purpose === 'alert') {
    throw new Error('Missing test confirmation');
  }
  return post({ action: 'confirm', token: notice.token });
}

beforeEach(() => {
  __resetNativeAuthStateForTests();
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'optional');
  vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', cutoff.toISOString());
  vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'false');
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-for-signup-' + randomUUID());
  mail.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('password verification for new signups only', () => {
  it('withholds both native tokens on signup and login, then accepts the latest link', async () => {
    const email = address();
    expect(await post({ email, password, createdAt: '2001-01-01' }, '/auth/native/register')).toEqual(blocked);
    const [owner] = await db.select().from(users).where(eq(users.email, email));
    expect(owner.emailVerified).toBeNull();
    expect(await login(email)).toEqual(blocked);
    expect(await db.select().from(mobileRefreshTokens).where(eq(mobileRefreshTokens.userId, owner.id))).toHaveLength(0);
    expect((await confirm(0)).body).toEqual({ status: 'invalid' });
    expect((await confirm(1)).body).toEqual({ status: 'confirmed' });
    expect(await login(email)).toMatchObject({
      code: 200,
      body: { userId: owner.id, jwt: expect.any(String), refreshToken: expect.any(String) },
    });
    expect(mail).toHaveBeenCalledTimes(2);
  }, 20000);

  it('keeps older logins and voluntary links working while denying anonymous replacements', async () => {
    const { email, id } = await fixture();
    await db
      .update(users)
      .set({ createdAt: new Date(cutoff.getTime() - 1), emailVerified: null })
      .where(eq(users.id, id));
    const signedIn = await login(email);
    expect(signedIn.code).toBe(200);
    const { jwt } = signedIn.body as { jwt: string };
    const verify = () => post({ action: 'verify-current', email }, '/auth/account-email', jwt);
    for (let attempt = 0; attempt < 4; attempt++) {
      expect((await verify()).body).toEqual({ status: 'sent' });
    }
    expect((await post({ action: 'resend', email })).body).toEqual({ status: 'sent' });
    const limiter = vi.spyOn(limits, 'checkRateLimitRedis');
    try {
      expect((await post(change(email, address()))).body).toEqual({ status: 'invalid' });
      expect(limiter).not.toHaveBeenCalledWith(expect.any(String), 'account-email-change', 5, 900_000);
    } finally {
      limiter.mockRestore();
    }
    expect(mail).toHaveBeenCalledTimes(4);
    expect((await verify()).body).toEqual({ status: 'sent' });
    expect((await verify()).code).toBe(429);
    expect((await confirm(4)).body).toEqual({ status: 'confirmed' });
    expect((await post(change(email, address()), '/auth/account-email', jwt)).body).toEqual({ status: 'invalid' });
  }, 15000);

  it('keeps public resend replies generic when the account has used its private allowance', async () => {
    const { email } = await fixture();
    for (let attempt = 0; attempt < 5; attempt++) {
      await limitAccountEmail(email, 'verify');
    }
    expect(await post({ action: 'resend', email })).toEqual({ code: 200, body: { status: 'sent' } });
    expect(mail).not.toHaveBeenCalled();
    for (let attempt = 1; attempt < 5; attempt++) {
      expect(await allowVerificationResend(db, email)).toBe(false);
    }
    expect((await post({ action: 'resend', email })).code).toBe(429);
  }, 10000);

  it('allows website delivery and password-authorized correction at the exact cutoff, despite an automatic stamp', async () => {
    const secret = randomUUID();
    vi.stubEnv('CURRENT_STORE_AUTH_RPC_SECRET', secret);
    const { email, id } = await fixture();
    await db.update(users).set({ createdAt: cutoff }).where(eq(users.id, id));
    expect(await login(email)).toEqual(blocked);
    const request = { email, clientKey: '203.0.113.13', issuedAt: Date.now(), locale: 'es' };
    expect(await post(request, WEB_VERIFICATION_DELIVERY_PATH, secret)).toEqual({
      code: 200,
      body: { status: 'sent' },
    });
    expect(mail.mock.calls[1]?.[0]).toMatchObject({ purpose: 'verify', recipient: email, locale: 'es' });
    const corrected = address();
    expect((await post(change(email, corrected), '/auth/account-email', 'expired')).code).toBe(401);
    expect((await post({ ...change(email, corrected), password: 'wrong' })).body).toEqual({ status: 'invalid' });
    expect((await post(change(email, corrected))).body).toEqual({ status: 'sent' });
    expect(mail.mock.calls[2]?.[0]).toMatchObject({ purpose: 'change', recipient: corrected });
    expect((await confirm(2)).body).toEqual({ status: 'confirmed' });
    expect((await confirm(1)).body).toEqual({ status: 'invalid' });
    expect(await accountEmailProof(db, id, corrected)).toMatchObject({ source: 'change' });
    expect(await login(corrected)).toMatchObject({ code: 200, body: { userId: id } });
  }, 15000);

  it.each(['apple', 'google'] as const)('keeps the old password locked after a first %s proof', async (provider) => {
    const { email, id } = await fixture();
    await db.transaction((tx) => recordAccountEmailProof(tx, id, email, provider));
    expect((await login(email)).code).toBe(401);
    expect((await post(change(email, address()))).body).toEqual({ status: 'invalid' });
    expect(mail).not.toHaveBeenCalled();
  });
});
