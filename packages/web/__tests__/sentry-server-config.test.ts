// @vitest-environment node
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it, vi } from 'vite-plus/test';

type StackFrame = { filename?: string; function?: string; lineno?: number; colno?: number };
type SentryHooks = {
  stackParser: (stack: string, skipFirstLines?: number) => StackFrame[];
  beforeSend: (event: Record<string, unknown>, hint: { originalException?: unknown }) => Record<string, unknown>;
  beforeSendTransaction: (event: Record<string, unknown>, hint: object) => unknown;
  beforeSendSpan: (span: Record<string, unknown>) => unknown;
  beforeSendLog: (log: Record<string, unknown>) => unknown;
  integrations: (defaults: TestIntegration[]) => TestIntegration[];
};
type TestIntegration = { name: string; processEvent?: (event: { exception: object }) => unknown };

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', async (importOriginal) => ({
  defaultStackParser: (await importOriginal<typeof import('@sentry/nextjs')>()).defaultStackParser,
  init: initMock,
  addEventProcessor: vi.fn(),
  requestDataIntegration: () => ({ name: 'RequestData' }),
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
    const failure = new DrizzleQueryError(selectUser, [`x\n    at ${email}`], cause);
    const { message } = failure;
    failure.stack = `Error: ${message}\n    at findUser (/app/packages/web/.next/server/chunks/12.js:7:8)`;
    const [realFrame, valueFrame] = hooks.stackParser(failure.stack, 1);
    expect(valueFrame.filename).toBe(email);
    // What the SDK does with the build directory before `beforeSend` runs.
    const sentFrame = { ...realFrame, filename: 'app:///_next/server/chunks/12.js' };

    const event = hooks.beforeSend(
      {
        exception: {
          values: [
            { type: 'PostgresError', value: cause.message },
            { type: 'Error', value: message, stacktrace: { frames: [sentFrame, valueFrame] } },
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
    // Only the live error in the hint tells which of the two frames is real.
    expect(event.exception).toMatchObject({ values: [{}, { stacktrace: { frames: [sentFrame] } }] });
    // The SQLSTATE tag the connection alert reads is still added.
    expect(event.tags).toMatchObject({ 'postgres.error_code': '22P02' });
  });

  it('reads lines around a frame from code files only, before the SDK rewrites their names', async () => {
    await import('../sentry.server.config');
    const { integrations } = initMock.mock.calls[0][0] as SentryHooks;
    const chunk = { filename: '/app/packages/web/.next/server/chunks/12.js', lineno: 7 };
    const notes = { filename: '/app/packages/web/notes.txt', lineno: 8 };
    const event = { exception: { values: [{ stacktrace: { frames: [chunk, notes] } }] } };
    const read: unknown[] = [];
    const contextLines = { name: 'ContextLines', processEvent: () => read.push(structuredClone([chunk, notes])) };
    const defaults = ['Graphql', 'RequestData', 'ContextLines', 'DistDirRewriteFrames'].map((name) =>
      name === 'ContextLines' ? contextLines : { name },
    );

    const used = integrations(defaults);
    expect(used.map(({ name }) => name)).toEqual(['ContextLines', 'DistDirRewriteFrames', 'RequestData']);
    await used[0].processEvent?.(event);
    // The SDK passes over a frame without a line number.
    expect(read).toEqual([[chunk, { filename: notes.filename }]]);
    expect(notes.lineno).toBe(8);
  });

  it('reads the stack of a long, hostile value in little time', async () => {
    await import('../sentry.server.config');
    const { stackParser } = initMock.mock.calls[0][0] as SentryHooks;
    const line = `${'at )'.repeat(100)}${' '.repeat(600)}x\n`;
    const { stack = '' } = new DrizzleQueryError(selectUser, [line.repeat(200)]);
    const start = performance.now();
    expect(stackParser(stack, 1).length).toBeGreaterThan(0);
    // The SDK's own parser takes over ten seconds.
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
