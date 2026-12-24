import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSchema, parse, validate } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';

const { server } = vi.hoisted(() => ({
  server: { sent: [] as { document: string; variables: unknown }[], answer: {} as object },
}));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables?: unknown) => {
      server.sent.push({ document, variables });
      return server.answer;
    },
  }),
}));

import { blockedUsers, blockUser, unblockUser } from '../user-block-requests';

const schema = buildSchema(typeDefs.join('\n'));

beforeEach(() => {
  server.sent = [];
});

describe('requests about blocks', () => {
  it.each<[string, () => Promise<unknown>, object | undefined]>([
    ['blockedUsers', () => blockedUsers(), undefined],
    ['blockUser', () => blockUser('kim'), { userId: 'kim' }],
    ['unblockUser', () => unblockUser('kim'), { userId: 'kim' }],
  ])('%s asks what the server knows, and hands over the answer', async (field, ask, variables) => {
    const answer = { from: 'the server' };
    server.answer = { [field]: answer };
    expect(await ask()).toBe(answer);
    expect(server.sent.map((sent) => sent.variables)).toEqual([variables]);
    const document = parse(server.sent[0]?.document ?? '');
    expect(validate(schema, document)).toEqual([]);
    expect(document.definitions[0]).toMatchObject({ selectionSet: { selections: [{ name: { value: field } }] } });
  });

  it('passes on what the server refuses', async () => {
    server.answer = Promise.reject(new Error('no'));
    await expect(blockUser('kim')).rejects.toThrow('no');
  });
});
