// @vitest-environment node
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it, vi } from 'vite-plus/test';

type SentryHooks = {
  beforeSend: (event: Record<string, unknown>, hint: { originalException?: unknown }) => Record<string, unknown>;
  beforeSendTransaction: (event: Record<string, unknown>, hint: object) => unknown;
  beforeSendSpan: (span: Record<string, unknown>) => unknown;
  beforeSendLog: (log: Record<string, unknown>) => unknown;
};

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({
  init: initMock,
  addEventProcessor: vi.fn(),
  requestDataIntegration: vi.fn(),
}));

const email = 'climber@example.com';
const selectUser = 'select "id" from "users" where "email" = $1';

describe('web server Sentry config', () => {
  it('keeps the values of a failed query out of errors, transactions, spans and logs', async () => {
    await import('../sentry.server.config');
    const hooks = initMock.mock.calls[0][0] as SentryHooks;
    const cause = Object.assign(new Error(`invalid input syntax for type uuid: "${email}"`), {
      code: '22P02',
      severity: 'ERROR',
    });
    const failure = new DrizzleQueryError(selectUser, [email], cause);
    const { message } = failure;

    const event = hooks.beforeSend(
      {
        exception: {
          values: [
            { type: 'PostgresError', value: cause.message },
            { type: 'Error', value: message },
          ],
        },
      },
      { originalException: failure },
    );
    const sent = [
      event,
      hooks.beforeSendTransaction({ type: 'transaction', transaction: message, spans: [] }, {}),
      hooks.beforeSendSpan({ description: message, data: { 'error.message': message } }),
      hooks.beforeSendLog({ level: 'error', message, attributes: { failure } }),
    ];

    expect(JSON.stringify(sent)).not.toContain(email);
    for (const payload of sent) {
      expect(JSON.stringify(payload)).toContain('= $1');
    }
    // The SQLSTATE tag the connection alert reads is still added.
    expect(event.tags).toMatchObject({ 'postgres.error_code': '22P02' });
  });
});
