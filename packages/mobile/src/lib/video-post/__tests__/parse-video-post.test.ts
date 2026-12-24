import { describe, expect, it } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { parseVideoPosts } from '../parse-video-post';
import type { VideoPost } from '../video-post';

const saved: VideoPost = {
  version: 1,
  id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  owner: 'alex',
  climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false },
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: '3f2504e0-4f89-41d3-9a0c-0305e82c3301.mov',
  bytes: 30_000_000,
  stage: { kind: 'uploading' },
  percent: 43,
  asked: true,
  handedOver: true,
  mobileData: 'allowed',
};
const parse = (...posts: unknown[]) => parseVideoPosts(JSON.stringify(posts), 'alex');

describe('parseVideoPosts', () => {
  it('reads back what was saved, in order', () => {
    const failed: VideoPost = {
      ...saved,
      id: '3f2504e0-4f89-41d3-9a0c-0305e82c3302',
      stage: { kind: 'failed', reason: 'kept-dropping' },
      mobileData: 'unasked',
    };
    expect(parse(failed, saved)).toEqual([failed, saved]);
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
    expect(parseVideoPosts(text, 'alex')).toEqual([]);
  });

  it.each([
    ['another version', { version: 2 }],
    ['another account', { owner: 'kim' }],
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
  ])('leaves out a post with %s, and keeps the others', (_, change) => {
    const other = { ...saved, id: '3f2504e0-4f89-41d3-9a0c-0305e82c3303' };
    expect(parse({ ...saved, ...change }, other)).toEqual([other]);
  });

  it('reads the rest of a post that lost its progress and choices', () => {
    const rest = { ...saved, percent: undefined, asked: undefined, handedOver: undefined, mobileData: undefined };
    expect(parse(rest)).toEqual([
      // Not knowing whether the server was asked means asking it.
      { ...saved, percent: 0, asked: true, handedOver: false, mobileData: 'unasked' },
    ]);
    expect(parse({ ...saved, percent: 400 })[0].percent).toBe(99);
  });

  it('keeps the first of two posts with one id', () => {
    expect(parse(saved, { ...saved, percent: 90 })).toEqual([saved]);
  });
});
