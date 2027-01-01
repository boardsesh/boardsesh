import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildASTSchema, parse, validate, visit, type GraphQLSchema } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';

const { server } = vi.hoisted(() => ({
  server: { schema: null as unknown, asked: [] as string[], answer: {} as object },
}));
/** Refuses a document over any field that it doesn't know, in the words of a real server. */
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string) => {
      server.asked.push(document);
      const errors = validate(server.schema as GraphQLSchema, parse(document));
      if (errors.length > 0) {
        throw new Error(JSON.stringify({ response: { errors: errors.map(({ message }) => ({ message })) } }));
      }
      return server.answer;
    },
  }),
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));

import { GET_CREW_FEED } from '@boardsesh/graphql/operations';
import { askLogExtras } from '../../climb-videos/ask-log-extras';
import { askOwnPost } from '../../climb-videos/ask-own-post';
import { linksElsewhereRefusal, logUuidRefusal, wallSizeRefusal } from '../../climb-videos/server-refuses';
import { commentedVideo } from '../../comment-review/comment-review-requests';
import { askWithoutWallSize } from '../ask-for-videos';
import * as requests from '../climb-video-requests';

const today = parse(typeDefs.join('\n'));
const without = (...fields: string[]) =>
  buildASTSchema(visit(today, { FieldDefinition: ({ name }) => (fields.includes(name.value) ? null : undefined) }));
const BEFORE_SIZES = without('wallSize', 'wallSizes');
const says = /\bwallSizes?\b/;

beforeEach(() => {
  Object.assign(server, { schema: BEFORE_SIZES, asked: [], answer: {} });
  for (const refusal of [wallSizeRefusal, logUuidRefusal, linksElsewhereRefusal]) {
    refusal.forget();
  }
});

describe('a server from before the sizes of walls', () => {
  it.each<[string, () => Promise<unknown>, object]>([
    ['the videos of a climb', () => requests.climbVideos('kilter', 'abc'), { climbVideos: [] }],
    ['the videos of a climber', () => requests.userVideos('kim', 20, 0), { userVideos: [] }],
    ['one video', () => requests.climbVideo('one'), { climbVideo: null }],
    [
      'the feed',
      () => requests.climbVideoFeed({ boardName: 'kilter', layoutId: 1, angle: 40 }, null),
      { climbVideoFeed: { items: [] } },
    ],
    ['their boards', () => requests.climbVideoBoards('kilter', 'abc', []), { climbVideoBoards: { boards: [] } }],
    ['a new board', () => requests.setClimbVideoBoard('one', null), { setClimbVideoBoard: { id: 'one' } }],
    ['what is on a log', () => askLogExtras(['log']), { logExtras: [] }],
    [
      'their own post',
      () => askOwnPost('one'),
      { climbVideoAccess: { canWatch: true }, profile: { id: 'alex' }, climbVideo: null },
    ],
    ['a video in moderation', () => commentedVideo('one'), { climbVideo: null }],
    ['the crew', () => askWithoutWallSize(GET_CREW_FEED, {}), { crewFeed: { items: [] } }],
  ])('still gives %s, and is not asked for sizes again for a while', async (_what, ask, answer) => {
    server.answer = answer;
    await ask();
    await ask();
    expect(server.asked.map((document) => says.test(document))).toEqual([true, false, false]);
  });

  it('is asked again once that is a while ago', async () => {
    server.answer = { climbVideos: [] };
    wallSizeRefusal.learn(new Error('Cannot query field "wallSize" on type "ClimbVideo".'), Date.now() - 16 * 60_000);
    server.schema = buildASTSchema(today);
    await requests.climbVideos('kilter', 'abc');
    expect([server.asked.length, says.test(server.asked[0]), wallSizeRefusal.wasRefused()]).toEqual([1, true, false]);
  });

  it('gives the lists without anything newer when it knows none of it', async () => {
    server.schema = without('wallSize', 'wallSizes', 'logUuid', 'linksElsewhere');
    server.answer = { climbVideos: [] };
    await requests.climbVideos('kilter', 'abc');
    expect(server.asked).toHaveLength(2);
    expect(server.asked[1]).not.toMatch(/wallSize|logUuid|linksElsewhere/);
  });
});
