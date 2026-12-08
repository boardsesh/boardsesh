import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { RECOVERY_COMMAND_PATHS } from '@boardsesh/auth-protocol';
import { POST } from '../route';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  database: vi.fn(() => {
    throw new Error('Unexpected web credential access');
  }),
  mail: vi.fn(),
  capture: vi.fn(),
  rate: vi.fn(),
  delay: vi.fn(async () => {}),
}));
vi.mock('@/app/lib/db/db', () => ({ getDb: mocks.database }));
vi.mock('@boardsesh/email', () => ({ sendPasswordResetEmail: mocks.mail }));
vi.mock('@sentry/nextjs', () => ({ captureException: mocks.capture }));
vi.mock('@/app/lib/auth/rate-limiter', () => ({ checkRateLimit: mocks.rate, getClientIp: () => 'local-test-ip' }));
vi.mock('@/app/lib/auth/password-reset', () => ({ consistentDelay: mocks.delay }));

const generic = { message: 'If an account exists for this email, a reset link will be sent.' };
const recipient = 'Stored.Case@example.test';
const token = `pr1_${'A'.repeat(43)}`;
const mailPlan = { kind: 'uid-password-reset-v1', recipient, token, expiresAt: '2026-12-09T04:00:00.000Z' };

function request() {
  return new NextRequest('https://untrusted.example.test/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.7', 'cf-connecting-ip': '192.0.2.8' },
    body: JSON.stringify({ email: 'stored.case@example.test' }),
  });
}
function backend(result: Record<string, unknown>, status: number) {
  return vi.fn(async (_url: string, init: { body: string }) => {
    const { operation, requestId } = JSON.parse(init.body) as { operation: string; requestId: string };
    return Response.json({ protocolVersion: 2, requestId, operation, ...result }, { status });
  });
}
describe('default public forgot-password issuer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CURRENT_STORE_WEB_AUTH_MODE', 'legacy');
    vi.stubEnv('CURRENT_STORE_AUTH_BACKEND_ORIGIN', 'https://backend.boardsesh.test');
    vi.stubEnv('CURRENT_STORE_AUTH_RPC_SECRET', 'owned-distinct-forgot-rpc-secret-32bytes');
    vi.stubEnv('NEXTAUTH_SECRET', 'different-cookie-key');
    vi.stubEnv('BASE_URL', 'https://www.boardsesh.test');
    vi.stubEnv('NEXTAUTH_URL', 'https://www.boardsesh.test');
    mocks.rate.mockReturnValue({ limited: false });
    mocks.mail.mockResolvedValue(undefined);
  });
  afterEach(() => {
    expect(mocks.database).not.toHaveBeenCalled();
    expect(mocks.delay).toHaveBeenCalledWith(expect.any(Number), 1500);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('sends only the committed recipient and token from the default recovery backend', async () => {
    const transport = backend({ outcome: 'accepted', mailPlan }, 200);
    vi.stubGlobal('fetch', transport);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(generic);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(transport).toHaveBeenCalledOnce();
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`https://backend.boardsesh.test${RECOVERY_COMMAND_PATHS['forgot-password']}`);
    expect(JSON.parse(init.body)).not.toHaveProperty('clientAddress');
    expect(mocks.mail).toHaveBeenCalledExactlyOnceWith(recipient, token, 'https://www.boardsesh.test');
  });
  it('keeps ineligible accounts and SMTP failures indistinguishable', async () => {
    vi.stubGlobal('fetch', backend({ outcome: 'accepted' }, 200));
    expect(await (await POST(request())).json()).toEqual(generic);
    expect(mocks.mail).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', backend({ outcome: 'accepted', mailPlan }, 200));
    mocks.mail.mockRejectedValueOnce(new Error(`Sensitive ${token}`));
    expect(await (await POST(request())).json()).toEqual(generic);
    const error = mocks.capture.mock.calls[0][0] as Error;
    expect(error.message).toBe('Password recovery email delivery failed');
    expect(error.cause).toBeUndefined();
  });
  it.each([
    [{ outcome: 'error', code: 'validation_error', message: 'Invalid email address' }, 400],
    [{ outcome: 'error', code: 'rate_limited', retryAfterSeconds: 17 }, 429],
  ] as const)('projects the finite backend error %#', async (reply, status) => {
    vi.stubGlobal('fetch', backend(reply, status));
    const response = await POST(request());
    expect(response.status).toBe(status);
    if (status === 429) expect(response.headers.get('retry-after')).toBe('17');
    expect(mocks.mail).not.toHaveBeenCalled();
  });
  it('keeps the released public rate limit before any private call', async () => {
    mocks.rate.mockReturnValue({ limited: true, retryAfterSeconds: 29 });
    const transport = vi.fn();
    vi.stubGlobal('fetch', transport);
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('29');
    expect(mocks.rate).toHaveBeenCalledWith('forgot-password:local-test-ip', 5, 60_000);
    expect(transport).not.toHaveBeenCalled();
  });
  it('returns unavailable after an old backend refuses the path without retrying or mailing', async () => {
    const transport = vi.fn().mockResolvedValue(Response.json({ error: 'disabled' }, { status: 404 }));
    vi.stubGlobal('fetch', transport);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(transport).toHaveBeenCalledOnce();
    expect(mocks.mail).not.toHaveBeenCalled();
  });
});
