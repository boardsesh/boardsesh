import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSchema,
  getNamedType,
  isObjectType,
  parse,
  TypeInfo,
  validate,
  visit,
  visitWithTypeInfo,
  type DocumentNode,
} from 'graphql';
import { CLIMB_VIDEO_RULES_VERSION, typeDefs } from '@boardsesh/shared-schema';

const { server } = vi.hoisted(() => ({
  server: {
    account: 1,
    sent: [] as { document: string; variables: unknown }[],
    answer: {} as object,
    refuses: null as RegExp | null,
  },
}));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables?: unknown) => {
      server.sent.push({ document, variables });
      if (server.refuses?.test(document)) {
        if (server.refuses.test('$tickUuid')) {
          throw new Error('Unknown argument "tickUuid" on field "Query.climbVideoBoards".');
        }
        const unknown = ['logUuid', 'linksElsewhere', 'wallSize', 'wallSizes'].filter((field) =>
          server.refuses?.test(field),
        );
        throw new Error(unknown.map((field) => `Cannot query field "${field}" on type "ClimbVideo".`).join(' '));
      }
      return server.answer;
    },
  }),
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => server.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === server.account,
}));

import { postFates } from '../../climb-videos/post-fates';
import {
  boardOfLogRefusal,
  linksElsewhereRefusal,
  logUuidRefusal,
  wallSizeRefusal,
} from '../../climb-videos/server-refuses';
import { videoCommentCounts } from '../../climb-videos/video-comment-counts';
import { videoLikes } from '../../climb-videos/video-likes';
import { videoLogs } from '../../climb-videos/video-logs';
import { myRow } from '../../climb-videos/__tests__/fixture';
import * as links from '../../link-reports/beta-link-report-requests';
import * as blocks from '../../user-blocks/user-block-requests';
import * as comments from '../../comment-review/comment-review-requests';
import * as climbers from '../../user-reports/climber-report-requests';
import * as reports from '../climb-video-report-requests';
import * as requests from '../climb-video-requests';

const linkAnswer: links.ResolveBetaLinkReportsInput = {
  boardType: 'kilter',
  climbUuid: 'abc',
  link: 'https://www.instagram.com/reel/One/',
  decision: 'TAKE_OFF',
  upTo: '7',
  reason: 'SPAM',
};
const linkReport: links.ReportBetaLinkInput = {
  boardType: 'kilter',
  climbUuid: 'abc',
  link: 'https://www.instagram.com/reel/One/',
  reason: 'OTHER',
  note: 'why',
};
const schema = buildSchema(typeDefs.join('\n'));
const post: requests.PostClimbVideoInput = {
  id: 'one',
  boardName: 'kilter',
  climbUuid: 'abc',
  angle: 40,
  isMirror: false,
  bytes: 9,
  trimStartMs: null,
  trimEndMs: null,
  muted: true,
  coverAtMs: null,
};

/**
 * The fields of an object type that a request leaves out, which the app's own types say are always there.
 * `linksElsewhere` isn't: only the lists have it. Nor is `largePosterUrl`, which only the crew feed asks for.
 * A board has a size as well, but whoever sees the board has no use for that.
 */
const NOT_ALWAYS = ['ClimbVideo.linksElsewhere', 'ClimbVideo.largePosterUrl', 'ClimbVideoBoard.wallSize'];
function leftOut(document: DocumentNode) {
  const typeInfo = new TypeInfo(schema);
  const missing: string[] = [];
  visit(
    document,
    visitWithTypeInfo(typeInfo, {
      SelectionSet({ selections }) {
        const type = getNamedType(typeInfo.getParentType());
        const isSpread = selections.some(({ kind }) => kind === 'FragmentSpread');
        if (!isObjectType(type) || isSpread || ['Query', 'Mutation'].includes(type.name)) {
          return;
        }
        const asked = selections.map((field) => (field.kind === 'Field' ? field.name.value : ''));
        missing.push(
          ...Object.keys(type.getFields())
            .filter((field) => !asked.includes(field))
            .map((field) => `${type.name}.${field}`)
            .filter((field) => !NOT_ALWAYS.includes(field)),
        );
      },
    }),
  );
  return missing;
}

beforeEach(() => {
  server.sent = [];
  server.refuses = null;
  logUuidRefusal.forget();
  linksElsewhereRefusal.forget();
  boardOfLogRefusal.forget();
  wallSizeRefusal.forget();
  videoLogs.clear();
  videoCommentCounts.clear();
});

describe('requests about climb videos, reports and blocks', () => {
  it.each<[string, () => Promise<unknown>, object | undefined]>([
    ['climbVideoAccess', () => requests.climbVideoAccess(), undefined],
    [
      'acceptClimbVideoRules',
      () => requests.acceptClimbVideoRules(3),
      { version: 3, displayedVersion: CLIMB_VIDEO_RULES_VERSION },
    ],
    ['postClimbVideo', () => requests.postClimbVideo(post), { input: post }],
    ['climbVideos', () => requests.climbVideos('kilter', 'abc'), { boardName: 'kilter', climbUuid: 'abc' }],
    ['userVideos', () => requests.userVideos('kim', 20, 40), { userId: 'kim', limit: 20, offset: 40 }],
    [
      'climbVideoFeed',
      () => requests.climbVideoFeed({ boardName: 'kilter', layoutId: 1, angle: 40 }, 'next', 20),
      { boardName: 'kilter', layoutId: 1, angle: 40, after: 'next', first: 20 },
    ],
    ['crewVideoRings', () => requests.crewVideoRings(), {}],
    ['climbVideoPlayback', () => requests.climbVideoPlayback('one'), { id: 'one' }],
    ['climbVideoPlaybacks', () => requests.climbVideoPlaybacks(['one', 'two']), { ids: ['one', 'two'] }],
    [
      'climbVideoBoards',
      () => requests.climbVideoBoards('kilter', 'abc', ['board-1']),
      { boardName: 'kilter', climbUuid: 'abc', alsoBoardUuids: ['board-1'] },
    ],
    [
      'climbVideoBoards',
      () => requests.climbVideoBoards('kilter', 'abc', [], 'tick-1'),
      { boardName: 'kilter', climbUuid: 'abc', alsoBoardUuids: [], tickUuid: 'tick-1' },
    ],
    ['setClimbVideoBoard', () => requests.setClimbVideoBoard('one', null), { id: 'one', boardUuid: null }],
    ['setClimbVideoBoard', () => requests.setClimbVideoWallSize('one', 10), { id: 'one', wallSizeId: 10 }],
    ['deleteClimbVideo', () => requests.deleteClimbVideo('one'), { id: 'one' }],
    [
      'reportClimbVideo',
      () => reports.reportClimbVideo('one', 'OTHER', 'why'),
      { id: 'one', reason: 'OTHER', note: 'why' },
    ],
    ['appealClimbVideo', () => reports.appealClimbVideo('one', null), { id: 'one', note: null }],
    ['removeClimbVideoFromWall', () => reports.removeClimbVideoFromWall('one'), { id: 'one' }],
    ['climbVideoReports', () => reports.climbVideoReports(20, 'next'), { limit: 20, cursor: 'next' }],
    ['climbVideoPostingStops', () => reports.climbVideoPostingStops(20, 40), { limit: 20, offset: 40 }],
    [
      'resolveClimbVideoReports',
      () => reports.resolveClimbVideoReports('one', 'TAKE_DOWN', 7, 'ABUSE'),
      { id: 'one', decision: 'TAKE_DOWN', revision: 7, reason: 'ABUSE' },
    ],
    ['setClimbVideoPosting', () => reports.setClimbVideoPosting('kim', false), { userId: 'kim', allowed: false }],
    [
      'reportClimber',
      () => climbers.reportClimber('kim', 'OTHER', 'why'),
      { userId: 'kim', reason: 'OTHER', note: 'why' },
    ],
    ['climberReports', () => climbers.climberReports(20, 'next'), { limit: 20, cursor: 'next' }],
    [
      'resolveClimberReports',
      () => climbers.resolveClimberReports('kim', 'DEALT_WITH', '7', 'Talked to them.'),
      { climberId: 'kim', decision: 'DEALT_WITH', upTo: '7', note: 'Talked to them.' },
    ],
    ['commentReports', () => comments.commentReports(20, 'next'), { limit: 20, cursor: 'next' }],
    [
      'resolveCommentReports',
      () => comments.resolveCommentReports('one', 'REMOVE', '7'),
      { commentUuid: 'one', decision: 'REMOVE', upTo: '7' },
    ],
    ['climbVideo', () => comments.commentedVideo('one'), { id: 'one' }],
    ['betaLinkReports', () => links.betaLinkReports(20, 'next'), { limit: 20, cursor: 'next' }],
    ['reportBetaLink', () => links.reportBetaLink(linkReport), { input: linkReport }],
    ['resolveBetaLinkReports', () => links.resolveBetaLinkReports(linkAnswer), { input: linkAnswer }],
    ['betaLinkTakenOffReason', () => links.betaLinkTakenOffReason('n1'), { notificationUuid: 'n1' }],
    ['blockedUsers', () => blocks.blockedUsers(), undefined],
    ['blockUser', () => blocks.blockUser('kim'), { userId: 'kim' }],
    ['unblockUser', () => blocks.unblockUser('kim'), { userId: 'kim' }],
  ])('%s asks what the server knows, for every field, and hands over the answer', async (field, ask, variables) => {
    // A list for most of them, and the page of the feed has its list inside.
    const answer: object = Object.assign([], { items: [] });
    server.answer = { [field]: answer };
    expect(await ask()).toBe(answer);
    expect(server.sent.map((sent) => sent.variables)).toEqual([variables]);
    const document = parse(server.sent[0]?.document ?? '');
    expect(validate(schema, document)).toEqual([]);
    expect(document.definitions[0]).toMatchObject({ selectionSet: { selections: [{ name: { value: field } }] } });
    expect(leftOut(document)).toEqual([]);
  });

  it.each([
    ['a climb', 'climbVideos', () => requests.climbVideos('kilter', 'abc')],
    ['a climber', 'userVideos', () => requests.userVideos('kim', 20, 0)],
    [
      'the feed',
      'climbVideoFeed',
      () => requests.climbVideoFeed({ boardName: 'kilter', layoutId: 1, angle: 40 }, null),
    ],
  ])('hands the likes in the list of %s to every screen, unless it is older news', async (_what, field, ask) => {
    const listOf = (video: object) => (field === 'climbVideoFeed' ? { items: [{ reason: 'TRIED', video }] } : [video]);
    videoLikes.clear();
    server.answer = { [field]: listOf({ id: 'one', likeCount: 4, viewerLiked: false }) };
    const early = ask();
    await videoLikes.wish('one', true, { liked: false, count: 4 }, async () => ({ liked: true, count: 5 }));
    await early;
    expect(videoLikes.get('one')).toEqual({ liked: true, count: 5 });
    server.answer = { [field]: listOf({ id: 'one', likeCount: 7, viewerLiked: true }) };
    await ask();
    expect(videoLikes.get('one')).toEqual({ liked: true, count: 7 });
  });

  it('takes the list without the logs from an older server, and does not try it again on every climb', async () => {
    server.refuses = /logUuid/;
    server.answer = { climbVideos: [] };
    await expect(requests.climbVideos('kilter', 'abc')).resolves.toEqual([]);
    await expect(requests.climbVideos('kilter', 'def')).resolves.toEqual([]);
    expect(server.sent.map(({ document }) => document.includes('logUuid'))).toEqual([true, false, false]);
  });

  it('does without the links that a video stands in for on a server from before those, and keeps the logs', async () => {
    server.refuses = /linksElsewhere/;
    server.answer = { climbVideos: [] };
    await expect(requests.climbVideos('kilter', 'abc')).resolves.toEqual([]);
    await expect(requests.climbVideos('kilter', 'def')).resolves.toEqual([]);
    expect(server.sent.map(({ document }) => document.includes('linksElsewhere'))).toEqual([true, false, false]);
    expect(server.sent.every(({ document }) => document.includes('logUuid'))).toBe(true);
  });

  it('asks a server that knows neither only once more', async () => {
    server.refuses = /logUuid|linksElsewhere/;
    server.answer = { userVideos: [] };
    await expect(requests.userVideos('kim', 20, 0)).resolves.toEqual([]);
    expect(server.sent).toHaveLength(2);
    expect(validate(schema, parse(server.sent[1]?.document ?? ''))).toEqual([]);
  });

  it('gets the boards from a server from before they went by the log, and does not try that again', async () => {
    server.refuses = /\$tickUuid/;
    const answer = { boards: [], loggedOnUuid: null };
    server.answer = { climbVideoBoards: answer };
    await expect(requests.climbVideoBoards('kilter', 'abc', [], 'tick-1')).resolves.toBe(answer);
    await expect(requests.climbVideoBoards('kilter', 'def', [], 'tick-2')).resolves.toBe(answer);
    expect(server.sent.map(({ document }) => document.includes('$tickUuid'))).toEqual([true, false, false]);
    expect(server.sent[1]?.variables).toEqual({ boardName: 'kilter', climbUuid: 'abc', alsoBoardUuids: [] });
  });

  it('does not ask for the boards twice when that fails for another reason', async () => {
    server.answer = Promise.reject(new Error('offline'));
    await expect(requests.climbVideoBoards('kilter', 'abc', [], 'tick-1')).rejects.toThrow('offline');
    expect(server.sent).toHaveLength(1);
  });

  it('trusts the names of the logs again once that server was replaced', async () => {
    const aWhileAgo = Date.now() - 16 * 60_000;
    logUuidRefusal.learn(new Error('Cannot query field "logUuid" on type "ClimbVideo".'), aWhileAgo);
    server.answer = { userVideos: [] };
    await requests.userVideos('kim', 20, 0);
    expect(logUuidRefusal.wasRefused()).toBe(false);
  });

  const LISTS: [string, (video: object) => object, () => Promise<unknown>][] = [
    ['a climb', (video) => ({ climbVideos: [video] }), () => requests.climbVideos('kilter', 'abc')],
    ['a climber', (video) => ({ userVideos: [video] }), () => requests.userVideos('kim', 20, 0)],
    ['one video', (video) => ({ climbVideo: video }), () => requests.climbVideo('one')],
    [
      'the feed',
      (video) => ({ climbVideoFeed: { items: [{ reason: 'TRIED', video }] } }),
      () => requests.climbVideoFeed({ boardName: 'kilter', layoutId: 1, angle: 40 }, null),
    ],
  ];
  it.each(LISTS)(
    'learns from %s which log a video is on, and has the same videos from an older server',
    async (...of) => {
      const [, listOf, ask] = of;
      const video = { id: 'one', state: 'READY', logUuid: 'log', likeCount: 0, viewerLiked: false };
      server.answer = listOf(video);
      const answer = await ask();
      expect(videoLogs.logOf('one')).toBe('log');
      server.refuses = /logUuid/;
      await expect(ask()).resolves.toEqual(answer);
      expect(server.sent.map(({ document }) => document.includes('logUuid'))).toEqual([true, true, false]);
    },
  );

  it.each(LISTS)(
    'teaches the next climber on this phone nothing from %s that the last one asked for',
    async (...of) => {
      const [, listOf, ask] = of;
      server.answer = listOf({ id: 'one', state: 'READY', logUuid: 'log', likeCount: 3, commentCount: 3 });
      const asking = ask();
      server.account += 1;
      await asking;
      expect([videoLogs.logOf('one'), videoCommentCounts.get('one')]).toEqual([undefined, undefined]);
    },
  );

  it('does not ask twice when a list fails for another reason', async () => {
    server.answer = Promise.reject(new Error('offline'));
    await expect(requests.climbVideos('kilter', 'abc')).rejects.toThrow('offline');
    expect(server.sent).toHaveLength(1);
  });

  it('passes on what the server refuses', async () => {
    server.answer = Promise.reject(new Error('no'));
    await expect(requests.deleteClimbVideo('one')).rejects.toThrow('no');
  });
});

describe('a post that was called gone', () => {
  it.each<[string, () => Promise<unknown>, (rows: unknown[]) => object]>([
    ['of a climb', () => requests.climbVideos('kilter', 'abc'), (rows) => ({ climbVideos: rows })],
    ['of a climber', () => requests.userVideos('alex', 50, 0), (rows) => ({ userVideos: rows })],
  ])('is there again as soon as a list %s has it', async (_, ask, answer) => {
    postFates.hear([myRow({ id: 'send', state: 'REMOVED' })]);
    expect(postFates.get('send')?.kind).toBe('gone');
    server.answer = answer([myRow({ id: 'send', logUuid: 'log-1' })]);
    await ask();
    expect(postFates.get('send')).toMatchObject({ kind: 'there', row: { logUuid: 'log-1' } });
    postFates.clear();
  });
});

it('knows on which log a video is as soon as the server has moved it', async () => {
  postFates.hear([myRow({ id: 'send', logUuid: 'log-1' })]);
  server.answer = { setClimbVideoLog: myRow({ id: 'send', logUuid: 'log-2' }) };
  await requests.setClimbVideoLog('send', 'log-2');
  expect(postFates.get('send')).toMatchObject({ kind: 'there', row: { logUuid: 'log-2' } });
  postFates.clear();
});
