import { once } from 'node:events';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { Socket } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { createGraphQLClient, execute, INITIAL_RETRY_DELAY_MS } from '@boardsesh/graphql-client';
import { CLIENT_IDENTITY_CONNECTION_PARAM, CLIENT_IDENTITY_HEADER } from '@boardsesh/shared-schema/client-identity';
import { getIntrospectionQuery } from 'graphql';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { WebSocket } from 'ws';
import { logRefusedRequest } from '../graphql/refused-request-log';
import {
  MAX_OPERATION_CHARACTERS,
  MAX_OPERATION_LINES,
  MAX_OPERATION_TOKENS,
  MAX_REQUEST_BYTES,
} from '../graphql/request-limits';
import { startServer } from '../server';
import { logger } from '../utils/logger';
import { postOnOneConnection } from './helpers/post-on-one-connection';

// Counts every refusal. The log itself only has a line for the first in a minute.
vi.mock('../graphql/refused-request-log', { spy: true });

/** The size and length limits on a GraphQL request, over the real server and a real socket. */

const CLIENT = 'boardsesh-mobile/2.9.0 (ios; build 45)';
const OPERATION = '{ __typename }';
const ANSWER = { data: { __typename: 'Query' } };
const TOO_LONG = [
  {
    query: `{ ${'__typename '.repeat(MAX_OPERATION_TOKENS)}}`,
    reached: { unit: 'tokens', limit: MAX_OPERATION_TOKENS },
    error: {
      message: 'The operation is too long: the limit is 1000 tokens',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    },
  },
  {
    query: OPERATION.padEnd(MAX_OPERATION_CHARACTERS + 1),
    reached: { unit: 'characters', size: MAX_OPERATION_CHARACTERS + 1, limit: MAX_OPERATION_CHARACTERS },
    error: {
      message: 'The operation is too long: the limit is 20000 characters',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    },
  },
  {
    query: OPERATION + '\n'.repeat(MAX_OPERATION_LINES),
    reached: { unit: 'lines', size: MAX_OPERATION_LINES + 1, limit: MAX_OPERATION_LINES },
    error: {
      message: 'The operation is too long: the limit is 1000 lines',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    },
  },
];
/** The names of all fields, 30 times. */
const LARGE_INTROSPECTION = `{ __schema { types {
  ${Array.from({ length: 30 }, (_, index) => `list${index}: fields { name }`).join(' ')}
} } }`;
const INTROSPECTION_ERROR = {
  message: expect.stringMatching(/^Introspection cost limit of \d+ exceeded$/),
  extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
};
const TOO_LARGE = { errors: [{ message: 'The request is too large', extensions: { code: 'PAYLOAD_TOO_LARGE' } }] };
const CHUNK_BYTES = 64 * 1024;

/** `wrap` around a note of exactly the length that makes the whole text `bytes` long. */
function textOfBytes(bytes: number, wrap: (note: string) => string): string {
  return wrap('n'.repeat(bytes - Buffer.byteLength(wrap(''))));
}

const bodyOfBytes = (bytes: number) =>
  textOfBytes(bytes, (note) => JSON.stringify({ query: OPERATION, variables: { note } }));

let server: Awaited<ReturnType<typeof startServer>>;
let port = 0;
const originalPort = process.env.PORT;

beforeAll(async () => {
  process.env.PORT = '0';
  server = await startServer({ host: '127.0.0.1' });
  if (!server.httpServer.listening) {
    await once(server.httpServer, 'listening');
  }
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP test server address');
  }
  port = address.port;
});

afterAll(async () => {
  server.cleanupIntervals();
  server.wss.clients.forEach((client) => client.terminate());
  await new Promise<void>((resolve) => server.wss.close(() => resolve()));
  server.httpServer.closeAllConnections();
  await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  if (originalPort === undefined) {
    delete process.env.PORT;
  } else {
    process.env.PORT = originalPort;
  }
});

beforeEach(() => {
  vi.mocked(logRefusedRequest).mockClear();
  vi.spyOn(logger, 'warn').mockImplementation(() => logger);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const refusals = () => vi.mocked(logRefusedRequest).mock.calls.map(([refused]) => refused);

describe('over HTTP', () => {
  type Answer = { status?: number; json: unknown; headers: IncomingHttpHeaders };

  /** Sends the whole body before it looks at the answer. */
  function post(
    body: string | Buffer,
    { headers = {}, chunked = false }: { headers?: Record<string, string>; chunked?: boolean } = {},
  ): Promise<Answer> {
    const bytes = Buffer.from(body);
    return new Promise((resolve, reject) => {
      const sent = httpRequest(
        {
          port,
          host: '127.0.0.1',
          path: '/graphql',
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [CLIENT_IDENTITY_HEADER]: CLIENT,
            ...(chunked ? { 'transfer-encoding': 'chunked' } : { 'content-length': String(bytes.byteLength) }),
            ...headers,
          },
        },
        (response) => {
          const received: Buffer[] = [];
          response.on('data', (chunk: Buffer) => received.push(chunk));
          response.on('error', reject);
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              json: JSON.parse(Buffer.concat(received).toString('utf8')),
              headers: response.headers,
            }),
          );
        },
      );
      sent.on('error', reject);
      for (let start = 0; start < bytes.byteLength; start += CHUNK_BYTES) {
        sent.write(bytes.subarray(start, start + CHUNK_BYTES));
      }
      sent.end();
    });
  }

  it.each([false, true])('answers a request of exactly the limit (chunked: %j)', async (chunked) => {
    const answer = await post(bodyOfBytes(MAX_REQUEST_BYTES), { chunked });
    expect(answer).toMatchObject({ status: 200, json: ANSWER });
  });

  it.each([false, true])('refuses one byte more (chunked: %j)', async (chunked) => {
    const refused = await post(bodyOfBytes(MAX_REQUEST_BYTES + 1), {
      chunked,
      headers: { origin: 'http://localhost:3000' },
    });
    expect(refused).toMatchObject({ status: 413, json: TOO_LARGE });
    // A browser may read it like any other answer.
    expect(refused.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    // Counting stops at the limit, so only a declared size is known.
    const size = chunked ? undefined : MAX_REQUEST_BYTES + 1;
    expect(refusals()).toEqual([{ transport: 'http', client: CLIENT, unit: 'bytes', size, limit: MAX_REQUEST_BYTES }]);
  });

  it.each([false, true])('takes in the rest and answers the next request (chunked: %j)', async (chunked) => {
    const received = await postOnOneConnection({
      port,
      path: '/graphql',
      bodies: [bodyOfBytes(MAX_REQUEST_BYTES * 2), bodyOfBytes(1_000)],
      chunked,
      until: JSON.stringify(ANSWER),
    });
    expect(received.match(/^HTTP\/1\.1 \d+/gm)).toEqual(['HTTP/1.1 413', 'HTTP/1.1 200']);
  });

  it('counts bytes and not characters', async () => {
    const query = `${OPERATION} # é`;
    const body = (bytes: number) => textOfBytes(bytes, (note) => JSON.stringify({ query, variables: { note } }));
    expect((await post(body(MAX_REQUEST_BYTES), { chunked: true })).status).toBe(200);
    expect((await post(body(MAX_REQUEST_BYTES + 1), { chunked: true })).status).toBe(413);
  });

  it('reads a small request that comes in chunks', async () => {
    const answer = await post(JSON.stringify({ query: '{ kind: __typename }' }), { chunked: true });
    expect(answer).toMatchObject({ status: 200, json: { data: { kind: 'Query' } } });
  });

  it('does not unpack a compressed request', async () => {
    const answer = await post(gzipSync(JSON.stringify({ query: OPERATION })), {
      headers: { 'content-encoding': 'gzip' },
    });
    expect(answer.status).toBe(400);
  });

  it.each(TOO_LONG)('refuses an operation over the limit of $reached.unit', async ({ query, reached, error }) => {
    // The same text from two clients: each gets the error and each is counted.
    const clients = [CLIENT, 'boardsesh-web/1.0.0'];
    for (const client of clients) {
      const answer = await post(JSON.stringify({ query }), { headers: { [CLIENT_IDENTITY_HEADER]: client } });
      expect(answer.json).toEqual({ errors: [error] });
    }
    expect(refusals()).toEqual(clients.map((client) => ({ transport: 'http', client, ...reached })));
    expect(await post(JSON.stringify({ query: OPERATION }))).toMatchObject({ status: 200, json: ANSWER });
  });

  it('checks the depth of an operation', async () => {
    const query = `{ __type(name: "Query") { ${'ofType { '.repeat(10)}name${' }'.repeat(10)} } }`;
    const answer = await post(JSON.stringify({ query }));
    expect(answer.json).toMatchObject({
      errors: [{ message: 'Syntax Error: Query depth limit of 10 exceeded, found 12.' }],
    });
    expect(refusals()).toEqual([]);
  });

  it('names a field conflict only when the operation is valid otherwise', async () => {
    const conflict = 'a: __type(name: "Query") { name } a: __type(name: "Climb") { name }';
    const errorsOf = async (query: string) => {
      const { errors } = (await post(JSON.stringify({ query }))).json as { errors: { message: string }[] };
      return errors.map(({ message }) => message);
    };
    expect(await errorsOf(`{ ${conflict} missing }`)).toEqual(['Cannot query field "missing" on type "Query".']);
    expect(await errorsOf(`{ ${conflict} }`)).toEqual([expect.stringContaining('they have differing arguments')]);
  });

  it('names ten conflicts, each with its two fields', async () => {
    const conflicts = Array.from({ length: 12 }, (_, index) => `a${index}: kind a${index}: name`);
    const query = `{ __type(name: "Query") {\n${conflicts.join('\n')} } }`;
    const answer = await post(JSON.stringify({ query }));
    expect(answer.json).toEqual({
      errors: conflicts.slice(0, 10).map((conflict, index) => ({
        message: expect.stringContaining(`Fields "a${index}" conflict because "kind" and "name" are different fields`),
        locations: [
          { line: index + 2, column: 1 },
          { line: index + 2, column: conflict.lastIndexOf(' a') + 2 },
        ],
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
      })),
    });
  });

  it('checks the cost of an introspection', async () => {
    const answer = await post(JSON.stringify({ query: LARGE_INTROSPECTION }));
    expect(answer.json).toEqual({ errors: [INTROSPECTION_ERROR] });
    expect(await post(JSON.stringify({ query: getIntrospectionQuery() }))).toMatchObject({
      status: 200,
      json: { data: { __schema: { queryType: { name: 'Query' } } } },
    });
  });
});

describe('over the socket', () => {
  type Reply = { id?: string; type: string; payload?: unknown };

  async function connectClient() {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/graphql`, 'graphql-transport-ws');
    const replies: Reply[] = [];
    let wake = () => {};
    socket.on('message', (raw) => {
      replies.push(JSON.parse((raw as Buffer).toString('utf8')) as Reply);
      wake();
    });
    const closed = new Promise<number>((resolve) => socket.once('close', (code) => resolve(code)));

    async function reply(matches: (candidate: Reply) => boolean): Promise<Reply> {
      for (;;) {
        const found = replies.find(matches);
        if (found) {
          return found;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }

    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'connection_init', payload: { [CLIENT_IDENTITY_CONNECTION_PARAM]: CLIENT } }));
    await reply(({ type }) => type === 'connection_ack');
    return { socket, closed, reply };
  }

  const subscribe = (id: string, query: string, note?: string) =>
    JSON.stringify({ id, type: 'subscribe', payload: { query, variables: { note } } });
  const messageOfBytes = (id: string, bytes: number) => textOfBytes(bytes, (note) => subscribe(id, OPERATION, note));

  it('answers operations up to the limit on one connection, then closes with 1009', async () => {
    const printed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { socket, closed, reply } = await connectClient();

    for (const id of ['first', 'second']) {
      socket.send(messageOfBytes(id, MAX_REQUEST_BYTES));
      expect(await reply((candidate) => candidate.id === id)).toMatchObject({ type: 'next', payload: ANSWER });
    }

    socket.send(messageOfBytes('third', MAX_REQUEST_BYTES + 1));
    expect(await closed).toBe(1009);
    expect(refusals()).toEqual([
      { transport: 'ws', client: CLIENT, unit: 'bytes', size: MAX_REQUEST_BYTES + 1, limit: MAX_REQUEST_BYTES },
    ]);
    expect(printed).not.toHaveBeenCalled();
  });

  it('adds up a message that comes in parts', async () => {
    const { socket, closed } = await connectClient();
    const message = Buffer.from(messageOfBytes('parts', MAX_REQUEST_BYTES + 1));
    const half = Math.floor(message.byteLength / 2);
    socket.send(message.subarray(0, half), { binary: false, fin: false });
    socket.send(message.subarray(half), { binary: false, fin: true });
    expect(await closed).toBe(1009);
  });

  it("is final for the apps' client, which sends the message once and connects again for the next", async () => {
    let connections = 0;
    const countConnection = () => {
      connections += 1;
    };
    server.wss.on('connection', countConnection);
    const client = createGraphQLClient({
      url: `ws://127.0.0.1:${port}/graphql`,
      webSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket,
    });
    try {
      const note = 'n'.repeat(MAX_REQUEST_BYTES);
      await expect(execute(client, { query: OPERATION, variables: { note } })).rejects.toMatchObject({ code: 1009 });
      await wait(INITIAL_RETRY_DELAY_MS * 1.5);
      expect(connections).toBe(1);

      expect(await execute(client, { query: OPERATION })).toEqual(ANSWER.data);
      expect(connections).toBe(2);
    } finally {
      server.wss.off('connection', countConnection);
      await client.dispose();
    }
  });

  it('leaves every other socket error to graphql-ws', async () => {
    const printed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { socket, closed } = await connectClient();
    // A frame of a type that does not exist.
    const { _socket: connection } = socket as unknown as { _socket: Socket };
    connection.write(Buffer.from([0x83, 0x80, 0, 0, 0, 0]));
    expect(await closed).toBe(1002);
    expect(printed.mock.calls.flat()).toContainEqual(expect.objectContaining({ code: 'WS_ERR_INVALID_OPCODE' }));
    expect(refusals()).toEqual([]);
  });

  it('checks the cost of an introspection and stays open', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => logger);
    const { socket, reply } = await connectClient();
    socket.send(subscribe('large', LARGE_INTROSPECTION));
    expect(await reply(({ id }) => id === 'large')).toEqual({
      id: 'large',
      type: 'error',
      payload: [INTROSPECTION_ERROR],
    });
    socket.send(subscribe('full', getIntrospectionQuery()));
    expect(await reply(({ id }) => id === 'full')).toMatchObject({
      type: 'next',
      payload: { data: { __schema: { queryType: { name: 'Query' } } } },
    });
    socket.terminate();
  });

  it.each(TOO_LONG)(
    'refuses an operation over the limit of $reached.unit and stays open',
    async ({ query, reached, error }) => {
      const errors = vi.spyOn(logger, 'error').mockImplementation(() => logger);
      const { socket, reply } = await connectClient();

      for (const attempt of ['long', 'again']) {
        socket.send(subscribe(attempt, query));
        expect(await reply(({ id }) => id === attempt)).toEqual({ id: attempt, type: 'error', payload: [error] });
      }
      socket.send(subscribe('next', OPERATION));
      expect(await reply(({ id }) => id === 'next')).toMatchObject({ type: 'next', payload: ANSWER });

      expect(socket.readyState).toBe(WebSocket.OPEN);
      const refusal = { transport: 'ws', client: CLIENT, ...reached };
      expect(refusals()).toEqual([refusal, refusal]);
      expect(errors).not.toHaveBeenCalled();
      socket.terminate();
    },
  );
});
