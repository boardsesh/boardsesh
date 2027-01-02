import { inspect } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError } from 'graphql';

// What HTTP and the socket answer, log and report when an operation with a Wi-Fi password in it
// fails. The real servers and the real type definitions; only what a resolver does is made up.

const { mockLogger, captureException, resolver } = vi.hoisted(() => ({
  mockLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  captureException: vi.fn(),
  resolver: { run: vi.fn<() => unknown>(() => null) },
}));
vi.mock('../utils/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/logger')>()),
  logger: mockLogger,
}));
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  captureException,
}));
// Mask as production does.
vi.mock('@boardsesh/db/client/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/db/client/config')>()),
  isLocalDevelopment: () => false,
  isTestEnvironment: () => false,
}));
vi.mock('../services/room-manager', () => ({
  roomManager: {
    registerClient: vi.fn(async () => 'participant-1'),
    removeClient: vi.fn(async () => undefined),
    clearBoardWriterForConnection: vi.fn(async () => undefined),
    disconnectClient: vi.fn(async () => undefined),
    markClientClosing: vi.fn(() => false),
  },
}));
vi.mock('../graphql/index', async () => {
  const { makeExecutableSchema } = await import('@graphql-tools/schema');
  const { typeDefs } = await import('@boardsesh/shared-schema');
  return {
    schema: makeExecutableSchema({
      typeDefs,
      resolvers: {
        Mutation: {
          saveGymGuestWifi: () => resolver.run(),
          revealGymGuestWifiPassword: () => resolver.run(),
        },
      },
    }),
  };
});

import { sanitizeGuestWifiError } from '../graphql/guest-wifi-privacy';
import { answeredErrors, GraphqlTestServer } from './helpers/graphql-test-server';

const PASSWORD = 'ten-a-muerte-2027';
const SERIAL = 'KLT-SECRET-88';
const LATITUDE = '47.123456';
const SECRETS = [PASSWORD, SERIAL, LATITUDE];

const SAVE = 'mutation Save($input: SaveGymGuestWifiInput!) { saveGymGuestWifi(input: $input) { ssid } }';
const REVEAL =
  'mutation Reveal($input: RevealGymGuestWifiPasswordInput!) { revealGymGuestWifiPassword(input: $input) { password } }';
const saveWith = (fields: string) =>
  `saveGymGuestWifi(input: { gymUuid: "g", passwordAccess: SHARED, ${fields} }) { ssid }`;
const revealWith = (fields: string) => `revealGymGuestWifiPassword(input: { gymUuid: "g", ${fields} }) { password }`;

type Request = [label: string, query: string, variables?: unknown];

const UNREADABLE: Request[] = [
  [
    'a variable of another shape',
    SAVE,
    { input: { gymUuid: 'g', ssid: 'Gym', passwordAccess: 'SHARED', password: [PASSWORD] } },
  ],
  [
    'a variable with a field too many',
    SAVE,
    { input: { gymUuid: 'g', ssid: 'Gym', passwordAccess: 'SHARED', pass: PASSWORD } },
  ],
  ['the password where its access goes', SAVE, { input: { gymUuid: 'g', ssid: 'Gym', passwordAccess: PASSWORD } }],
  ['a position that is text', REVEAL, { input: { gymUuid: 'g', position: { latitude: LATITUDE, longitude: 8 } } }],
  [
    'a serial of another shape',
    REVEAL,
    { input: { gymUuid: 'g', heardBoards: [{ boardType: 'kilter', observedSerialNumber: [SERIAL] }] } },
  ],
  ['a literal of another shape', `mutation { ${saveWith(`ssid: "Gym", password: ["${PASSWORD}"]`)} }`],
  [
    'a literal with an unknown field',
    `mutation { ${saveWith(`ssid: "Gym", ${PASSWORD.replaceAll('-', '_')}: "x", password: "${PASSWORD}"`)} }`,
  ],
  ['a literal serial in the wrong place', `mutation { ${revealWith(`heardBoards: "${SERIAL}"`)} }`],
  ['a document that stops halfway', `mutation { ${saveWith(`ssid: "Gym", password: "${PASSWORD}"`)}`],
  ['a literal string that never ends', `mutation { saveGymGuestWifi(input: { password: "${PASSWORD}`],
  // Valid until it runs: GraphQL then prints the whole argument, with the field's own path.
  [
    'an argument that only fails while it runs',
    `mutation Save($ssid: String = "Gym") { ${saveWith(`ssid: $ssid, password: "${PASSWORD}"`)} }`,
    { ssid: null },
  ],
  [
    'a position that only fails while it runs',
    `mutation Reveal($longitude: Float = 8) { ${revealWith(`position: { latitude: ${LATITUDE}, longitude: $longitude }`)} }`,
    { longitude: null },
  ],
];

let server: GraphqlTestServer;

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
  vi.clearAllMocks();
  resolver.run.mockReset().mockReturnValue(null);
});

const TRANSPORTS = [
  ['HTTP', async (query: string, variables?: unknown) => (await server.runOnHttp(query, variables)).errors],
  [
    'the socket',
    async (query: string, variables?: unknown) => answeredErrors(await server.runOnSocket(query, variables)),
  ],
] as const;

/** Everything that left the process, whole: also what hides behind an error's own fields. */
function expectNothingSaid(answer: unknown): void {
  const written = Object.values(mockLogger).flatMap((level) => level.mock.calls);
  const everything = [answer, written, captureException.mock.calls]
    .map((part) => inspect(part, { depth: 20, showHidden: true, maxStringLength: null, maxArrayLength: null }))
    .join('\n');
  for (const secret of [...SECRETS, PASSWORD.replaceAll('-', '_')]) {
    expect(everything).not.toContain(secret);
  }
}

describe.each(TRANSPORTS)('a Wi-Fi password or a place on %s', (_transport, run) => {
  it.each(UNREADABLE)('is not repeated for %s', async (_what, query, variables) => {
    const errors = await run(query, variables);
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) {
      expect(error.message).toBe('Wi-Fi request could not be processed');
    }
    expect(resolver.run).not.toHaveBeenCalled();
    expectNothingSaid(errors);
  });

  const inline = `mutation { ${saveWith(`ssid: "Gym", password: "${PASSWORD}"`)} }`;

  it('leaves with what a resolver says, without the document', async () => {
    resolver.run.mockImplementation(() => {
      throw new GraphQLError('A Wi-Fi password is 8 to 63 characters long.', {
        extensions: { code: 'GYM_WIFI_PASSWORD' },
      });
    });
    const errors = await run(inline);
    expect(errors).toMatchObject([
      {
        message: 'A Wi-Fi password is 8 to 63 characters long.',
        path: ['saveGymGuestWifi'],
        extensions: { code: 'GYM_WIFI_PASSWORD' },
      },
    ]);
    expectNothingSaid(errors);
  });

  it('is not in what a mistake of ours leaves behind, which is still reported', async () => {
    resolver.run.mockImplementation(() => {
      throw new TypeError('network is undefined');
    });
    const errors = await run(inline);
    expect(errors).toHaveLength(1);
    expect(captureException.mock.calls.length + mockLogger.error.mock.calls.length).toBeGreaterThan(0);
    expectNothingSaid(errors);
  });

  it('is not in the answer to a database failure', async () => {
    resolver.run.mockImplementation(() => {
      const cause = Object.assign(new Error('relation "gym_guest_wifi" does not exist'), { code: '42P01' });
      throw new DrizzleQueryError('insert into "gym_guest_wifi" values ($1)', ['Gym'], cause);
    });
    const errors = await run(inline);
    expect(errors).toMatchObject([{ extensions: { code: 'INTERNAL_SERVER_ERROR' } }]);
    expectNothingSaid(errors);
  });

  it('changes nothing for another document', async () => {
    const errors = await run('{ missingField }');
    expect(errors[0].message).toContain('Cannot query field');
  });
});

describe('an error of a private document', () => {
  it('keeps the code, the retry delay and the status, and no other field', () => {
    const original = new GraphQLError(PASSWORD, {
      originalError: new Error(PASSWORD),
      extensions: { code: 'RATE_LIMITED', password: PASSWORD, retryAfterSeconds: 7 },
    });
    const sanitized = sanitizeGuestWifiError(original, SAVE);
    expect(sanitized.extensions).toEqual({ code: 'RATE_LIMITED', retryAfterSeconds: 7 });
    expect(inspect(sanitized, { depth: 20, showHidden: true })).not.toContain(PASSWORD);
  });
});
