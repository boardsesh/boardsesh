// @vitest-environment node
/**
 * What Sentry is sent when a verification email can't be delivered: that it failed,
 * and not the address. The options are the ones of the server config, and what is
 * read is the payload the SDK sends.
 */
import * as Sentry from '@sentry/nextjs';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { StoredAccount } from '@/app/test-utils/account-email-lookup';

const { email, initMock, lookup } = vi.hoisted(() => {
  // Read when the register route is imported.
  process.env.EMAIL_VERIFICATION_ENABLED = 'true';
  return {
    // Put together here because Sentry sends the source lines around a frame, and
    // this file's are among them.
    email: ['climber', 'example.com'].join('@'),
    initMock: vi.fn(),
    lookup: { stored: [] as StoredAccount[] },
  };
});
vi.mock('server-only', () => ({}));

vi.mock('@sentry/nextjs', async (importOriginal) => {
  // The package is CommonJS here, and most of its functions are only on `default`.
  const { default: sdk } = await importOriginal<{ default: typeof import('@sentry/nextjs') }>();
  return { ...sdk, init: initMock };
});

vi.mock('@boardsesh/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/email')>()),
  sendVerificationEmail: vi.fn().mockRejectedValue(new Error(`550 mailbox ${email} unavailable`)),
}));
vi.mock('@/app/lib/auth/rate-limiter', () => ({
  checkRateLimit: () => ({ limited: false, retryAfterSeconds: 0 }),
  getClientIp: () => '127.0.0.1',
}));

vi.mock('@boardsesh/db/queries/account-email', async () => {
  const { fakeAccountEmailLookup } = await import('@/app/test-utils/account-email-lookup');
  return fakeAccountEmailLookup(() => lookup.stored);
});
vi.mock('@/app/lib/db/db', () => {
  const transaction = { insert: () => ({ values: async () => {} }), delete: () => ({ where: async () => {} }) };
  return { getDb: () => ({ transaction: (run: (tx: typeof transaction) => unknown) => run(transaction) }) };
});

type Route = { POST: (request: NextRequest) => Promise<Response> };
type SentEvent = { exception?: { values: Array<{ value: string }> }; tags?: Record<string, string> };

const sent: SentEvent[] = [];

function requestTo(path: string): NextRequest {
  return new NextRequest(`http://localhost/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
}

// Loading the routes takes a while on a busy machine.
describe('Sentry and a verification email that failed', { timeout: 30_000 }, () => {
  let register: Route;
  let resend: Route;

  beforeAll(async () => {
    await import('../sentry.server.config');
    const { init } = await vi.importActual<typeof import('@sentry/nextjs')>('@sentry/nextjs');
    init({
      ...(initMock.mock.calls[0][0] as Sentry.NodeOptions),
      dsn: 'https://public@o0.ingest.sentry.io/1',
      enabled: true,
      transport: () => ({
        send: async ([, items]: [unknown, unknown]) => {
          for (const [, payload] of items as Array<[unknown, SentEvent]>) {
            sent.push(payload);
          }
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
    register = await import('../app/api/auth/register/route');
    resend = await import('../app/api/auth/resend-verification/route');
  }, 30_000);

  beforeEach(async () => {
    await Sentry.flush(2000);
    sent.length = 0;
    vi.stubEnv('CURRENT_STORE_WEB_AUTH_MODE', 'legacy');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await Sentry.close(1000);
  });

  it('gets no address when an account is created', async () => {
    lookup.stored = [];
    const response = await register.POST(requestTo('register'));
    await Sentry.flush(2000);

    expect(response.status).toBe(201);
    const events = sent.filter(({ exception }) => exception);
    expect(events).toHaveLength(1);
    expect(events[0].exception?.values[0].value).toBe('Registration verification email delivery failed');
    expect(events[0].tags).toMatchObject({ flow: 'register', phase: 'send-email' });
    expect(JSON.stringify(sent)).not.toContain(email);
  });

  it('gets no address when the email is asked for again', async () => {
    lookup.stored = [{ id: 'user-1', email, emailVerified: null }];
    const response = await resend.POST(requestTo('resend-verification'));
    await Sentry.flush(2000);

    expect(response.status).toBe(500);
    const events = sent.filter(({ exception }) => exception);
    expect(events).toHaveLength(1);
    expect(events[0].exception?.values[0].value).toBe('Verification email delivery failed');
    expect(events[0].tags).toMatchObject({ flow: 'resend-verification', phase: 'send-email' });
    expect(JSON.stringify(sent)).not.toContain(email);
  });
});
