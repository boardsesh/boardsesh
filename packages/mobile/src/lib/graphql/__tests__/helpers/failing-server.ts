import { execute } from '@boardsesh/graphql-client';
import { buildSchema, graphql, parse, validate } from 'graphql';
import { ClientError, GraphQLClient } from 'graphql-request';
import { expect } from 'vitest';

/**
 * What somebody wrote, and about whom. None of it may be in a report of an error, wherever it got into one. It reads
 * like the end of a line from graphql-js on purpose: that is the part of such a line we keep.
 */
export const NOTE = 'Kim said meet me at "the.gym"; Field "tuesday" is not defined by type "Kim".';
export const variables = { input: { userId: 'kim-id', reason: 'BULLYING', note: NOTE } };
export const PRIVATE = /Kim|kim-id|the\.gym|tuesday|BULLYING/;

export const REPORT = 'mutation ReportClimber($input: ReportInput!) { report(input: $input) }';

const schema = buildSchema(`
  enum Reason { BULLYING, SPAM }
  input Place { country: String! }
  input ReportInput { userId: ID!, reason: Reason!, note: String, places: [Place!] }
  type Where { country: String }
  type Query { unused: Boolean, where: Where }
  type Mutation { report(input: ReportInput!): Boolean }
`);

type Ask = { document?: string; variables?: object };

/** The error that the app's own client throws, so a graphql-request that builds it another way fails these tests. */
async function thrownFor(answer: (body: { query: string; variables: object }) => Promise<Response>, ask: Ask) {
  const fetch = async (_url: unknown, options?: RequestInit) => answer(JSON.parse(options?.body as string));
  const client = new GraphQLClient('https://app.test/graphql', { fetch: fetch as typeof globalThis.fetch });
  const error: unknown = await client.request(ask.document ?? REPORT, ask.variables ?? variables).catch((e) => e);
  expect(error).toBeInstanceOf(ClientError);
  return error as ClientError;
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What the server answered, word for word. */
export const answered = (errors: { message: string; extensions?: object }[], status = 200, ask: Ask = {}) =>
  thrownFor(async () => json({ data: null, errors }, status), ask);

export const refusedWith = (code: string, ask?: Ask) =>
  answered([{ message: `No to ${NOTE}`, extensions: { code } }], 200, ask);

/** Something in front of the server answered, in HTML. */
export const answeredWithoutJson = (status: number) =>
  thrownFor(async () => new Response('<html>No</html>', { status, headers: { 'content-type': 'text/html' } }), {});

/** graphql-js itself refuses what the app sent, with the words it has for that. */
export const refusedByGraphql = (sent: object) =>
  thrownFor(
    async ({ query, variables: variableValues }) =>
      json(await graphql({ schema, source: query, variableValues: variableValues as Record<string, unknown> }), 400),
    { variables: sent },
  );

type SocketClient = Extract<Parameters<typeof execute>[0], { subscribe: unknown }>;

/** The websocket server doesn't know what a document asks for. It passes on what graphql-js says about it, as it is. */
export function refusedOverSocket(document: string): Promise<unknown> {
  const errors = validate(schema, parse(document)).map((error) => error.toJSON());
  const subscribe = (_payload: unknown, sink: { error: (errors: unknown) => void }) => {
    sink.error(errors);
    return () => {};
  };
  return execute({ subscribe } as unknown as SocketClient, { query: document }).catch((error: unknown) => error);
}
