import { describe, expect, it } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { parseVideoPosts } from '../parse-video-post';
import type { VideoPost } from '../video-post';

const saved: VideoPost = {
  version: 1,
  id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  owner: 'alex',
  climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false },
  boardUuid: 'board-1',
  wallSizeId: null,
  logUuid: '9f2504e0-4f89-41d3-9a0c-0305e82c3301',
  isBoundToLog: true,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: '3f2504e0-4f89-41d3-9a0c-0305e82c3301.mov',
  bytes: 30_000_000,
  isCut: true,
  stage: { kind: 'uploading' },
  percent: 43,
  landed: 8_388_608,
  asked: true,
  handedOver: true,
  isSentNatively: true,
  startedOver: true,
  earlierIds: ['3f2504e0-4f89-41d3-9a0c-0305e82c3300'],
  mobileData: 'allowed',
};
const BLUR = { id: 'layer-1', kind: 'blur', version: 1, content: {} };
const parseAll = (...posts: unknown[]) => parseVideoPosts(JSON.stringify(posts), 'alex');
const parse = (...posts: unknown[]) => parseAll(...posts).posts;

describe('parseVideoPosts', () => {
  it('retains an explicit confirmation across retries without upgrading an old queued post', () => {
    expect(parse({ ...saved, confirmPublicBeta: true })[0].confirmPublicBeta).toBe(true);
    expect(parse(saved)[0].confirmPublicBeta).toBeUndefined();
    expect(parse({ ...saved, confirmPublicBeta: 'true' })[0].confirmPublicBeta).toBeUndefined();
  });

  it('reads back what was saved, in order', () => {
    const failed: VideoPost = {
      ...saved,
      id: '3f2504e0-4f89-41d3-9a0c-0305e82c3302',
      stage: { kind: 'failed', reason: 'kept-dropping' },
      mobileData: 'unasked',
    };
    expect(parse(failed, saved)).toEqual([failed, saved]);
  });

  it('still knows which attempt it was made of, whatever else of that can not be read', () => {
    const source = { item: 'a'.repeat(64), bytes: null, editedAt: null };
    const known: VideoPost = { ...saved, attempt: { id: 'clip-1', source, isSendSeen: true } };
    expect(parse(known)).toEqual([known]);
    expect(parse({ ...saved, attempt: { id: 'clip-1', source: 7 } })).toEqual([
      { ...saved, attempt: { id: 'clip-1' } },
    ]);
    expect(parse({ ...saved, attempt: 'clip-1' })).toEqual([saved]);
  });

  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['half a text', '[{"version":1,'],
    ['a word', '"posts"'],
    ['null', 'null'],
    ['an object', '{"0":{}}'],
    ['a list of garbage', '[null,1,"a",[],{}]'],
  ])('finds no posts in %s', (_, text) => {
    expect(parseVideoPosts(text, 'alex')).toEqual({ posts: [], unread: [] });
  });

  it.each([['no'], [''], [7], [null], [{}]])('still sends one with %j for a board', (boardUuid) => {
    const { boardUuid: _named, ...older } = saved;
    const stored = boardUuid === 'no' ? older : { ...saved, boardUuid };
    expect(parseAll(stored)).toEqual({ posts: [{ ...saved, boardUuid: null }], unread: [] });
  });

  it('still knows how big they said the wall was', () => {
    const sized = { ...saved, boardUuid: null, wallSizeId: 10 };
    expect(parseAll(sized)).toEqual({ posts: [sized], unread: [] });
  });

  it.each([['no'], ['10'], [0], [1.5], [null], [{}]])('still sends one with %j for a size', (wallSizeId) => {
    // An app from before sizes saved no such field.
    const { wallSizeId: _said, ...older } = saved;
    const stored = wallSizeId === 'no' ? older : { ...saved, wallSizeId };
    expect(parseAll(stored)).toEqual({ posts: [saved], unread: [] });
  });

  it.each([['no'], [''], [7], [null], ['temp-1']])(
    'still sends one with %j for a log, for the server to find it',
    (logUuid) => {
      const { logUuid: _named, isBoundToLog: _bound, ...older } = saved;
      const stored = logUuid === 'no' ? older : { ...older, logUuid };
      expect(parseAll(stored)).toEqual({ posts: [{ ...saved, logUuid: null, isBoundToLog: false }], unread: [] });
    },
  );

  it('stays version 1, so an app from before logs can still send what this one saved', () => {
    expect(saved.version).toBe(1);
  });

  it.each([
    ['another version', { version: 2 }],
    ['no id', { id: undefined }],
    ['an id that is a path', { id: '../../../../../../../../../../../..' }],
    ['a file outside the folder', { file: '../secret.mp4' }],
    ['a file without a name', { file: '' }],
    ['no climb', { climb: null }],
    ['a climb without an angle', { climb: { ...saved.climb, angle: null } }],
    ['a climb without a side', { climb: { ...saved.climb, isMirror: 'no' } }],
    ['a broken edit', { edit: { ...saved.edit, trim: { startMs: 9, endMs: 1 } } }],
    ['an edit for a longer clip', { clipMs: 1_000 }],
    ['no size', { bytes: 0 }],
    ['half a byte', { bytes: 1.5 }],
    ['an unknown stage', { stage: { kind: 'floating' } }],
    ['an unknown reason', { stage: { kind: 'failed', reason: 'bad-luck' } }],
    ['a drawing on it, which this version would leave off', { edit: { ...saved.edit, layers: [BLUR] } }],
  ])('sends no post with %s, and keeps it as it was', (_, change) => {
    const other = { ...saved, id: '3f2504e0-4f89-41d3-9a0c-0305e82c3303' };
    const strange = JSON.parse(JSON.stringify({ ...saved, ...change })) as Record<string, unknown>;
    const { posts, unread } = parseAll(strange, other);
    expect(posts).toEqual([other]);
    expect(unread.map((each) => each.saved)).toEqual([strange]);
  });

  it('knows the video of a post it can not read, but never a path out of the folder', () => {
    const files = parseAll({ ...saved, version: 2 }, { ...saved, version: 2, file: '../secret.mp4' }).unread;
    expect(files.map(({ file }) => file)).toEqual([saved.file, null]);
  });

  it('leaves out a post of another account', () => {
    expect(parseAll({ ...saved, owner: 'kim' }, { ...saved, owner: 'kim', version: 2 }, saved)).toEqual({
      posts: [saved],
      unread: [],
    });
  });

  it('reads the rest of a post that lost its progress and choices', () => {
    const lost = { percent: undefined, landed: undefined, asked: undefined, handedOver: undefined, isCut: undefined };
    expect(
      parse({
        ...saved,
        ...lost,
        isSentNatively: undefined,
        startedOver: undefined,
        earlierIds: undefined,
        mobileData: undefined,
      }),
    ).toEqual([
      {
        ...saved,
        percent: 0,
        landed: 0,
        // Not knowing whether the server was asked means asking it.
        asked: true,
        handedOver: false,
        isSentNatively: false,
        startedOver: false,
        earlierIds: [],
        mobileData: 'unasked',
        // Nor whether the file is a cut: Instagram must not get more than was kept.
        isCut: false,
      },
    ]);
    expect(parse({ ...saved, percent: 400, landed: 90_000_000 })[0]).toMatchObject({
      percent: 99,
      landed: saved.bytes,
    });
  });

  it('reads only ids as the earlier names of a post', () => {
    const earlierIds = [saved.id, '../secret', 7, null];
    expect(parse({ ...saved, earlierIds })).toEqual([{ ...saved, earlierIds: [saved.id] }]);
    expect(parse({ ...saved, earlierIds: 'a' })).toEqual([{ ...saved, earlierIds: [] }]);
  });

  it('keeps the first of two posts with one id', () => {
    expect(parse(saved, { ...saved, percent: 90 })).toEqual([saved]);
  });
});
