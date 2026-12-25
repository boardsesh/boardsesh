/**
 * What a failed query and an operation over a limit leave behind on each transport:
 * one line of the real logger, and the report that goes to Sentry. A failed query is
 * reported by the mask, an operation over a limit by nobody.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { transports } from 'winston';
import { MAX_OPERATION_LINES } from '../graphql/request-limits';
import { logger } from '../utils/logger';
import { SentryWinstonTransport } from '../utils/sentry-transport';
import { capturingStream } from './helpers/captured-log';
import { email, expectNoValues, failedInsert, unknownWording } from './helpers/failed-insert';
import { answeredErrors, GraphqlTestServer, type AnsweredError } from './helpers/graphql-test-server';

const { failure, captureException } = vi.hoisted(() => ({
  failure: { error: new Error('not set') },
  captureException: vi.fn(),
}));

vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  captureException,
}));

vi.mock('../graphql/mask-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/mask-error')>()),
  shouldMaskDatabaseErrors: () => true,
}));

vi.mock('../services/room-manager', () => ({
  roomManager: {
    registerClient: vi.fn().mockResolvedValue('participant-1'),
    removeClient: vi.fn().mockResolvedValue(undefined),
    clearBoardWriterForConnection: vi.fn().mockResolvedValue(undefined),
    disconnectClient: vi.fn().mockResolvedValue(undefined),
    markClientClosing: vi.fn(() => false),
  },
}));

vi.mock('../graphql/index', async () => {
  const { makeExecutableSchema } = await import('@graphql-tools/schema');
  return {
    schema: makeExecutableSchema({
      typeDefs: 'type Query { gymName: String }',
      resolvers: {
        Query: {
          gymName: () => {
            throw failure.error;
          },
        },
      },
    }),
  };
});

type Run = (server: GraphqlTestServer, query: string) => Promise<AnsweredError[]>;

const TRANSPORTS: Array<{ transport: string; prefix: string; source: string; run: Run }> = [
  {
    transport: 'http',
    prefix: '[Yoga]',
    source: 'graphql-yoga-mask',
    run: async (server, query) => (await server.runOnHttp(query)).errors,
  },
  {
    transport: 'ws',
    prefix: 'GraphQL error:',
    source: 'graphql-ws-mask',
    run: async (server, query) => answeredErrors(await server.runOnSocket(query)),
  },
];

const FAILURES = [
  { name: 'a failed query', error: failedInsert(), keeps: 'insert into "users"', code: '23505' },
  {
    name: 'a driver error in words no list has',
    error: unknownWording(),
    keeps: 'text search configuration "[redacted]" does not exist',
    code: '42704',
  },
];

describe.each(TRANSPORTS)('over $transport', ({ transport, prefix, source, run }) => {
  let server: GraphqlTestServer;
  const { lines, stream } = capturingStream();
  const printing = [...logger.transports];
  const added = [
    new transports.Stream({ stream, level: 'warn' }),
    // What production attaches: it reports each error object that is logged.
    new SentryWinstonTransport({ nodeEnv: 'production', capture: captureException }),
  ];

  beforeAll(async () => {
    printing.forEach((printer) => (printer.silent = true));
    added.forEach((extra) => logger.add(extra));
    server = new GraphqlTestServer();
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
    added.forEach((extra) => logger.remove(extra));
    printing.forEach((printer) => (printer.silent = false));
  });

  beforeEach(() => {
    lines.length = 0;
    captureException.mockClear();
  });

  it.each(FAILURES)('$name is one line without its values and one report', async ({ error, keeps, code }) => {
    failure.error = error;
    expect(await run(server, '{ gymName }')).toEqual([
      {
        message: 'Something went wrong on our end. Please try again.',
        extensions: { code: 'INTERNAL_SERVER_ERROR' },
      },
    ]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(prefix);
    expect(lines[0]).toContain(keeps);
    expectNoValues(lines[0]);

    // The live error: Sentry's own step takes the values out of the event.
    expect(captureException).toHaveBeenCalledTimes(1);
    const [reported, context] = captureException.mock.calls[0];
    expect(reported).toBe(error.cause ?? error);
    expect(context).toMatchObject({ tags: { source, pgCode: code, graphqlField: 'gymName' } });
  });

  it('an operation over a limit has the line of the limit and no report', async () => {
    expect(await run(server, `{ gymName } # ${email}${'\n'.repeat(MAX_OPERATION_LINES)}`)).toEqual([
      {
        message: `The operation is too long: the limit is ${MAX_OPERATION_LINES} lines`,
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
      },
    ]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Request over the size limit');
    expect(lines[0]).toContain(`"transport":"${transport}"`);
    expect(lines[0]).not.toContain(email);
    expect(captureException).not.toHaveBeenCalled();
  });
});
