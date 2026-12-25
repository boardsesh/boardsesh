/**
 * What a client on the socket gets when an operation fails in the database: the
 * answer HTTP gives, with one report and one log line on our side. Runs the real
 * socket server and the real HTTP server on one small schema.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vite-plus/test';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError, getOperationAST, parse } from 'graphql';

type Hook = 'onConnect' | 'context' | 'onSubscribe';

const { failure, environment, sentryCaptureMock } = vi.hoisted(() => ({
  failure: {
    error: new Error('not set'),
    /** What the failing resolver does first. */
    beforeThrow: async () => {},
    /** The socket hook that fails, if any. */
    hook: null as Hook | null,
  },
  environment: { isLocal: false, isTest: false },
  sentryCaptureMock: vi.fn(),
}));

function failIn(hook: Hook): void {
  if (failure.hook === hook) {
    throw failure.error;
  }
}

vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  captureException: sentryCaptureMock,
}));

vi.mock('@boardsesh/db/client/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/db/client/config')>()),
  isLocalDevelopment: () => environment.isLocal,
  isTestEnvironment: () => environment.isTest,
}));

vi.mock('../graphql/context', async (importOriginal) => {
  const original = await importOriginal<typeof import('../graphql/context')>();
  return {
    ...original,
    getContext: (connectionId: string) => {
      failIn('context');
      return original.getContext(connectionId);
    },
  };
});

// Read in onSubscribe, for a document that can not be parsed.
vi.mock('../graphql/address-lookup-privacy', async (importOriginal) => {
  const original = await importOriginal<typeof import('../graphql/address-lookup-privacy')>();
  return {
    ...original,
    isAddressLookupDocument: (document: string) => {
      failIn('onSubscribe');
      return original.isAddressLookupDocument(document);
    },
  };
});

vi.mock('../services/room-manager', () => ({
  roomManager: {
    registerClient: async () => {
      failIn('onConnect');
      return 'participant-1';
    },
    removeClient: vi.fn().mockResolvedValue(undefined),
    clearBoardWriterForConnection: vi.fn().mockResolvedValue(undefined),
    disconnectClient: vi.fn().mockResolvedValue(undefined),
    markClientClosing: vi.fn(() => false),
  },
}));

vi.mock('../graphql/index', async () => {
  const { makeExecutableSchema } = await import('@graphql-tools/schema');
  const fail = async () => {
    await failure.beforeThrow();
    throw failure.error;
  };
  async function* oneValue() {
    yield { gymAdded: { id: 1 }, gymRenamed: 'Test Gym' };
  }
  async function* oneValueThenStop() {
    yield { gymRenamed: 'Test Gym' };
    await fail();
  }
  return {
    schema: makeExecutableSchema({
      typeDefs: `
        type Gym { id: Int, name: String }
        type Query { gymName: String, gyms: [Gym] }
        type Mutation { renameGym: String }
        type Subscription { gymAdded: Gym, gymRemoved: String, gymRenamed: String }
      `,
      resolvers: {
        Gym: { name: fail },
        Query: { gymName: fail, gyms: () => Array.from({ length: 8 }, (_, id) => ({ id })) },
        Mutation: { renameGym: fail },
        Subscription: {
          gymAdded: { subscribe: oneValue },
          gymRemoved: { subscribe: fail },
          gymRenamed: { subscribe: oneValueThenStop },
        },
      },
    }),
  };
});

import { createYogaInstance } from '../graphql/yoga';
import { createBackendLogger, logger } from '../utils/logger';
import { markErrorReported } from '../utils/sentry-dedupe';
import { SentryWinstonTransport } from '../utils/sentry-transport';
import { answerErrors, withMaskedThrow } from '../websocket/operation-errors';
import { answeredErrors, decodeFrame, GraphqlTestServer, type Frame } from './helpers/graphql-test-server';

const STATEMENT = 'select "name" from "gyms" where "id" = $1';
const MASKED_MESSAGE = 'Something went wrong on our end. Please try again.';
const MASKED_ERROR = { message: MASKED_MESSAGE, extensions: { code: 'INTERNAL_SERVER_ERROR' } };

function failedStatement(code = '42P01'): Error {
  const driverError = Object.assign(new Error('relation "gyms" does not exist'), { code });
  return new DrizzleQueryError(STATEMENT, ['Test Gym'], driverError);
}

describe('a failed operation on the socket', () => {
  let server: GraphqlTestServer;
  let errorLog: MockInstance<typeof logger.error>;

  beforeAll(async () => {
    vi.stubEnv('WS_ANON_CONNECTIONS_PER_SOCKET_PEER', '10000');
    server = new GraphqlTestServer();
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    environment.isLocal = false;
    environment.isTest = false;
    failure.error = failedStatement();
    failure.beforeThrow = async () => {};
    failure.hook = null;
    sentryCaptureMock.mockClear();
    errorLog = vi.spyOn(logger, 'error').mockImplementation(() => logger);
  });
  afterEach(() => vi.restoreAllMocks());

  function loggedOperations(prefix = 'GraphQL error:'): unknown[][] {
    return errorLog.mock.calls.filter((line) => (line[0] as unknown) === prefix);
  }

  it.each([
    ['a query', '{ gymName }', 'gymName', 'gymName'],
    ['a mutation', 'mutation { renameGym }', 'renameGym', 'renameGym'],
    ['a subscription before its first value', 'subscription { gymRemoved }', 'gymRemoved', 'gymRemoved'],
    ['a delivered value', 'subscription { gymAdded { id name } }', 'name', 'gymAdded.name'],
    ['a subscription that stops part way', 'subscription { gymRenamed }', 'gymRenamed', undefined],
  ])('answers, reports and logs %s once', async (_label, query, graphqlField, path) => {
    const frames = await server.runOnSocket(query);

    expect(answeredErrors(frames)).toEqual([MASKED_ERROR]);

    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    const [reported, context] = sentryCaptureMock.mock.calls[0];
    expect(reported).toBe(failure.error.cause);
    expect(context).toMatchObject({
      tags: { source: 'graphql-ws-mask', pgCode: '42P01', graphqlField },
      fingerprint: ['graphql-yoga-mask', '42P01', graphqlField],
    });

    expect(loggedOperations()).toEqual([
      ['GraphQL error:', [{ message: `Failed query: ${STATEMENT}\nparams: [redacted]`, code: '42P01', path }]],
    ]);
  });

  it.each(['{ gymName }', 'mutation { renameGym }'])('gives the errors HTTP gives for %s', async (query) => {
    const onHttp = await server.runOnHttp(query);
    expect(answeredErrors(await server.runOnSocket(query))).toEqual(onHttp.errors);
    expect(sentryCaptureMock.mock.calls.map(([, context]) => context.tags.source)).toEqual([
      'graphql-yoga-mask',
      'graphql-ws-mask',
    ]);
    expect(sentryCaptureMock.mock.calls[0][1].fingerprint).toEqual(sentryCaptureMock.mock.calls[1][1].fingerprint);
  });

  it('says 503 when the database could not be reached, which HTTP has as its status', async () => {
    failure.error = failedStatement('ECONNREFUSED');
    const errors = answeredErrors(await server.runOnSocket('{ gymName }'));
    expect(errors).toEqual([
      { message: MASKED_MESSAGE, extensions: { code: 'INTERNAL_SERVER_ERROR', http: { status: 503 } } },
    ]);
    expect((await server.runOnHttp('{ gymName }')).status).toBe(503);
  });

  it('passes on what a resolver says in its own words', async () => {
    failure.error = new GraphQLError('Pick a gym first', { extensions: { code: 'BAD_USER_INPUT' } });
    expect(answeredErrors(await server.runOnSocket('{ gymName }'))).toEqual([
      expect.objectContaining({
        message: 'Pick a gym first',
        path: ['gymName'],
        extensions: { code: 'BAD_USER_INPUT' },
      }),
    ]);
    await server.runOnHttp('{ gymName }');
    expect(sentryCaptureMock).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    ['a query', '{ gymName }', 'gymName'],
    ['a mutation', 'mutation { renameGym }', 'renameGym'],
    ['a subscription before its first value', 'subscription { gymRemoved }', 'gymRemoved'],
    ['a delivered value', 'subscription { gymAdded { id name } }', 'gymAdded.name'],
  ])('reports and logs a mistake in our own code once in %s', async (_label, query, path) => {
    failure.error = new TypeError('No gym to read');
    expect(answeredErrors(await server.runOnSocket(query))).toMatchObject([{ message: 'No gym to read' }]);

    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    const [reported, context] = sentryCaptureMock.mock.calls[0];
    expect(reported.originalError).toBe(failure.error);
    expect(context).toEqual({ tags: { source: 'graphql-ws' } });
    const stack = expect.arrayContaining([expect.stringContaining('websocket-operation-errors.test.ts')]);
    expect(loggedOperations()).toEqual([['GraphQL error:', [{ message: 'No gym to read', path, stack }]]]);
  });

  it('takes the frames in the line from behind the message', async () => {
    failure.error = new TypeError('No gym to read\n    at the wall (/gym.ts:1:1)');
    await server.runOnSocket('{ gymName }');
    const [, [entry]] = loggedOperations()[0] as [string, { message: string; stack: string[] }[]];
    expect(entry.message).toBe(failure.error.message);
    expect(entry.stack[0]).toContain('websocket-operation-errors.test.ts');
    expect(entry.stack.join()).not.toContain('/gym.ts');
  });

  it('keeps three frames of 256 characters in the line', async () => {
    failure.error = new TypeError('No gym to read');
    const frame = `at gym (/${'gym'.repeat(100)}.ts:1:1)`;
    failure.error.stack = ['TypeError: No gym to read', ...Array.from({ length: 5 }, () => `    ${frame}`)].join('\n');
    await server.runOnSocket('{ gymName }');
    const [, [entry]] = loggedOperations()[0] as [string, { stack: string[] }[]];
    expect(entry.stack).toEqual(Array.from({ length: 3 }, () => frame.slice(0, 256)));
  });

  it('reports and logs a mistake in our own code once on HTTP', async () => {
    failure.error = new TypeError('No gym to read');
    expect((await server.runOnHttp('{ gymName }')).errors).toMatchObject([
      { message: 'No gym to read', path: ['gymName'] },
    ]);
    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    expect(sentryCaptureMock.mock.calls[0][0].originalError).toBe(failure.error);
    expect(sentryCaptureMock.mock.calls[0][1]).toEqual({ tags: { source: 'graphql-yoga' } });
    expect(errorLog.mock.calls.map((line) => line.map(String))).toEqual([['[Yoga]', failure.error.stack]]);
  });

  it('does not take a request it can not read for a mistake in our own code', async () => {
    const response = await fetch(`http://${server.host}/graphql?query={ gymName }&variables=gym`);
    expect(response.ok).toBe(false);
    expect(sentryCaptureMock).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('answers each error of several, as HTTP does', async () => {
    failure.error = new AggregateError([failedStatement(), new Error('No more gyms')], 'Two gyms failed');
    const onHttp = await server.runOnHttp('{ gymName }');
    expect(answeredErrors(await server.runOnSocket('{ gymName }'))).toEqual(onHttp.errors);
    expect(onHttp.errors.map(({ message }) => message)).toEqual([MASKED_MESSAGE, 'No more gyms']);
    expect(loggedOperations()).toHaveLength(1);
  });

  it('answers a group without errors in its own words', async () => {
    failure.error = new AggregateError([], 'No gym answered');
    expect(answeredErrors(await server.runOnSocket('{ gymName }'))).toMatchObject([{ message: 'No gym answered' }]);
  });

  it('names the field of the operation that was asked for', () => {
    const query = 'subscription First { gymAdded { id } } subscription Second { gymRenamed }';
    const stopped = new GraphQLError('Stopped', { originalError: failure.error });
    expect(answerErrors([stopped], { query, operationName: 'Second' })).toMatchObject([MASKED_ERROR]);
    expect(sentryCaptureMock.mock.calls[0][1].tags.graphqlField).toBe('gymRenamed');
  });

  it.each(['{ gymName }', 'subscription { gymRenamed }'])(
    'does not report again what a resolver has reported in %s',
    async (query) => {
      markErrorReported(failure.error);
      expect(answeredErrors(await server.runOnSocket(query))).toEqual([MASKED_ERROR]);
      expect(sentryCaptureMock).not.toHaveBeenCalled();
      expect(loggedOperations()).toHaveLength(1);
    },
  );

  it.each(['{ gymName }', 'subscription { gymRenamed }'])(
    'does not report again what a resolver has logged in %s',
    async (query) => {
      const resolverLogger = createBackendLogger({
        loggerTransports: [new SentryWinstonTransport({ nodeEnv: 'production', capture: sentryCaptureMock })],
      });
      failure.beforeThrow = async () => void resolverLogger.error('Gym lookup failed:', failure.error);
      expect(answeredErrors(await server.runOnSocket(query))).toEqual([MASKED_ERROR]);
      expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
      expect(sentryCaptureMock.mock.calls[0][1].tags).toEqual({ source: 'winston-logger' });
      expect(loggedOperations()).toHaveLength(1);
    },
  );

  it.each([
    ['a query it no longer waits for', '{ gymName }', 'complete'],
    ['a subscription it no longer waits for', 'subscription { gymRemoved }', 'complete'],
    ['a query of a client that has left', '{ gymName }', 'leave'],
  ])('reports and logs %s once', async (_label, query, ending) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const socket = server.openSocket(query);
    await new Promise<void>((started) => {
      failure.beforeThrow = () => {
        started();
        return released;
      };
    });
    const answers: Frame[] = [];
    socket.on('message', (raw) => answers.push(decodeFrame(raw)));
    if (ending === 'leave') {
      socket.terminate();
      await vi.waitFor(() => expect(server.webSocketServer.clients.size).toBe(0));
    } else {
      // The pong says that the server has read the message before it.
      socket.send(JSON.stringify({ id: '1', type: 'complete' }));
      socket.send(JSON.stringify({ type: 'ping' }));
      await vi.waitFor(() => expect(answers).toEqual([{ type: 'pong' }]));
    }
    release();

    await vi.waitFor(() => expect(loggedOperations()).toHaveLength(1));
    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    expect(answeredErrors(answers)).toEqual([]);
    socket.terminate();
  });

  it('reports any other error that stops a subscription once', async () => {
    failure.error = new Error('No more gyms');
    expect(answeredErrors(await server.runOnSocket('subscription { gymRenamed }'))).toEqual([
      { message: 'No more gyms' },
    ]);
    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    expect(sentryCaptureMock.mock.calls[0][1]).toEqual({ tags: { source: 'graphql-ws' } });

    markErrorReported(failure.error);
    await server.runOnSocket('subscription { gymRenamed }');
    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
  });

  it('writes one line for a list that fails in every row', async () => {
    expect(answeredErrors(await server.runOnSocket('{ gyms { name } }'))).toHaveLength(8);
    expect(loggedOperations()).toHaveLength(1);
    const [, entries, rest] = loggedOperations()[0];
    expect(entries).toHaveLength(5);
    expect(rest).toBe('and 3 more');
  });

  it('keeps 256 characters of a path in the line', async () => {
    await server.runOnSocket(`{ ${'gym'.repeat(100)}: gymName }`);
    const [, [entry]] = loggedOperations()[0] as [string, { path: string }[]];
    expect(entry.path).toBe('gym'.repeat(100).slice(0, 256));
  });

  it.each([
    ['address lookup', '{ lookupGymAddressCoordinates }', 'Address lookup could not be processed'],
    ['board share link', '{ boardShareLinkPreview }', 'Board share link request could not be processed'],
    [
      'Apple Ads request',
      'mutation { exchangeAppleAdsAttribution }',
      'Apple Ads attribution request could not be processed',
    ],
  ])('answers and logs a refused %s in fixed words', (_label, query, message) => {
    const refusal = new GraphQLError('Pick a gym first', { nodes: getOperationAST(parse(query)) });
    expect(answerErrors([refusal], { query })).toMatchObject([{ message, extensions: { code: 'BAD_USER_INPUT' } }]);
    expect(loggedOperations()).toEqual([['GraphQL error:', [{ message, code: 'BAD_USER_INPUT', path: undefined }]]]);
  });

  it.each([
    ['onConnect', '{ gymName }'],
    ['context', '{ gymName }'],
    ['onSubscribe', '{ gymName'],
  ] as const)('closes the connection with our own words when %s fails', async (hook, query) => {
    failure.hook = hook;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const closed = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
      const socket = server.openSocket(query);
      socket.once('error', reject);
      socket.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });

    expect(closed).toEqual({ code: 4500, reason: MASKED_MESSAGE });
    expect(sentryCaptureMock).toHaveBeenCalledTimes(1);
    expect(loggedOperations()).toHaveLength(1);
  });

  it.each(['isLocal', 'isTest'] as const)('shows the raw error when %s, as HTTP does', async (setting) => {
    environment[setting] = true;
    const [error] = answeredErrors(await server.runOnSocket('{ gymName }'));
    expect(error.message).toBe(failure.error.message);
    expect(loggedOperations()).toHaveLength(1);
    const onHttp = await createYogaInstance().fetch(`http://${server.host}/graphql?query={ gymName }`);
    expect(await onHttp.json()).toMatchObject({ errors: [error] });
    expect(loggedOperations('[Yoga]')).toHaveLength(1);
    const [stopped] = answeredErrors(await server.runOnSocket('subscription { gymRenamed }'));
    expect(stopped.message).toBe(failure.error.message);
    expect(loggedOperations()).toHaveLength(2);
    const hook = withMaskedThrow(() => Promise.reject(failure.error));
    await expect(hook()).rejects.toBe(failure.error);
    expect(sentryCaptureMock).not.toHaveBeenCalled();
  });
});
