import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { stepPosts, type PostEvent, type Posts } from '../../video-post/post-queue';
import type { VideoPost } from '../../video-post/video-post';
import { fixture, testCatalog } from './fixtures';

const { queue } = vi.hoisted(() => ({ queue: { posts: [] as unknown[], listeners: new Set<() => void>() } }));
vi.mock('../../video-post/video-posts', () => ({
  videoPosts: {
    getState: () => ({ posts: queue.posts }),
    subscribe: (listener: () => void) => {
      queue.listeners.add(listener);
      return () => void queue.listeners.delete(listener);
    },
  },
}));
vi.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));

import { postFates } from '../../climb-videos/post-fates';
import { Archive } from '../archive';
import { parseRow } from '../catalog';
import { followPosts, rememberPosts } from '../follow-posts';

const post = (id: string, changes: Partial<VideoPost> = {}): VideoPost => ({
  version: 1,
  id,
  owner: 'alex',
  climb: { boardName: 'kilter', uuid: 'climb', name: 'The ridge', angle: 40, isMirror: false },
  boardUuid: null,
  wallSizeId: null,
  logUuid: null,
  isBoundToLog: false,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: `${id}.mp4`,
  bytes: 9,
  isCut: false,
  stage: { kind: 'processing' },
  percent: 99,
  landed: 9,
  asked: true,
  handedOver: false,
  isSentNatively: false,
  startedOver: false,
  earlierIds: [],
  mobileData: 'unasked',
  ...changes,
});
const tell = (...events: PostEvent[]) => {
  queue.posts = events.reduce<Posts>(stepPosts, queue.posts as Posts) as unknown[];
  queue.listeners.forEach((listener) => listener());
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

async function library(...postIds: (string | null)[]) {
  const { db, catalog } = await testCatalog();
  const archive = new Archive(
    'alex',
    'owner',
    'private',
    catalog,
    () => true,
    async () => db.close(),
  );
  const clips = postIds.map((postId) => fixture({ postId }));
  for (const clip of clips) {
    await catalog.stage(clip);
    await catalog.setState(clip.id, 'ready');
  }
  const kept = async () => {
    const rows = await Promise.all(clips.map(({ id }) => catalog.find(id)));
    return rows.map((row) => row && parseRow(row).postId);
  };
  return { archive, catalog, clips, kept };
}

let stop = () => {};
const follow = (archive: Archive) => {
  const stops = [rememberPosts(), followPosts(archive)];
  stop = () => stops.forEach((each) => each());
};
beforeEach(() => {
  queue.posts = [];
});
afterEach(() => {
  stop();
  postFates.renamed([...postFates.newNames('alex').keys(), ...postFates.newNames('kim').keys()]);
  postFates.clear();
});

describe('a post that goes up again under another id', () => {
  it.each<[string, Partial<VideoPost>, PostEvent]>([
    ['by itself, after a day', {}, { type: 'start-over', id: 'a', newId: 'b' }],
    ['after Try again', { stage: { kind: 'failed', reason: 'internal' } }, { type: 'try-again', id: 'a', newId: 'b' }],
  ])('%s takes its saved attempt along, and no other', async (_, changes, event) => {
    const { archive, kept } = await library('a', 'other', null);
    queue.posts = [post('a', changes)];
    follow(archive);
    tell(event);
    await settled();
    expect(await kept()).toEqual(['b', 'other', null]);
  });

  it('does so after a restart too, however many ids there were in between', async () => {
    const { archive, kept } = await library('a');
    queue.posts = [
      post('b', { stage: { kind: 'stopping' }, earlierIds: ['a'] }),
      post('c', { stage: { kind: 'uploading' }, earlierIds: ['a', 'b'] }),
    ];
    follow(archive);
    await settled();
    expect(await kept()).toEqual(['c']);
  });

  it('is tried again after the library could not be written to', async () => {
    const { archive, kept } = await library('a');
    const change = vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
    queue.posts = [post('b', { stage: { kind: 'uploading' }, percent: 1, earlierIds: ['a'] })];
    follow(archive);
    await settled();
    expect([await kept(), change.mock.calls.length]).toEqual([['a'], 1]);
    tell({ type: 'progress', id: 'b', percent: 2, landed: 9 });
    await settled();
    expect(await kept()).toEqual(['b']);
  });

  it('gives no attempt the id of one that the climber took back', async () => {
    const { archive, kept } = await library('a');
    queue.posts = [post('b', { stage: { kind: 'stopping' }, earlierIds: ['a'] })];
    follow(archive);
    await settled();
    expect(await kept()).toEqual(['a']);
  });

  it('takes one along that only hears of its first id after the second one', async () => {
    const { archive, clips, kept } = await library(null);
    queue.posts = [post('a')];
    follow(archive);
    tell({ type: 'start-over', id: 'a', newId: 'b' });
    await settled();
    await archive.update(clips[0].id, { postId: 'a' });
    await settled();
    expect(await kept()).toEqual(['b']);
  });

  it('is over once the post has left the queue, without any other news', async () => {
    const { archive, kept } = await library('a');
    queue.posts = [post('b', { earlierIds: ['a'] })];
    follow(archive);
    await settled();
    expect([await kept(), postFates.newNames('alex').size]).toEqual([['b'], 1]);
    tell({ type: 'forgotten', id: 'b' });
    await settled();
    expect(postFates.newNames('alex').size).toBe(0);
  });

  it('does not touch a library whose account just left', async () => {
    const { archive } = await library('a');
    const run = vi.spyOn(archive, 'run');
    vi.spyOn(archive, 'current').mockReturnValue(false);
    queue.posts = [post('b', { earlierIds: ['a'] })];
    follow(archive);
    await settled();
    expect(run).not.toHaveBeenCalled();
  });

  it('leaves an attempt alone that has moved to another climb since', async () => {
    const { archive, clips, kept } = await library('a');
    queue.posts = [post('b', { earlierIds: ['a'] })];
    const change = archive.change.bind(archive);
    vi.spyOn(archive, 'change').mockImplementationOnce(async (ids, apply) => {
      await archive.update(clips[0].id, { postId: null });
      return change(ids, apply);
    });
    follow(archive);
    await settled();
    expect(await kept()).toEqual([null]);
  });

  it('is nothing to the library of another account, and nothing any more once it is closed', async () => {
    const { archive, kept } = await library('a');
    queue.posts = [post('b', { owner: 'kim', earlierIds: ['a'] })];
    follow(archive);
    await settled();
    stop();
    queue.posts = [post('b', { earlierIds: ['a'] })];
    tell();
    await settled();
    expect(await kept()).toEqual(['a']);
  });
});

it('does not read the library for every percent of an upload', async () => {
  const { archive, catalog } = await library('b');
  const read = vi.spyOn(catalog.db, 'getAllAsync');
  queue.posts = [post('b', { stage: { kind: 'uploading' }, percent: 1, earlierIds: ['a'] })];
  follow(archive);
  await settled();
  for (let percent = 2; percent < 9; percent += 1) {
    tell({ type: 'progress', id: 'b', percent, landed: percent });
    await settled();
  }
  expect(read).toHaveBeenCalledTimes(1);
});

it('remembers what this phone sent: when the server does not have it later, it was deleted', async () => {
  const { archive } = await library('a');
  queue.posts = [post('a')];
  follow(archive);
  postFates.look(['a', 'from-another-phone'], async () => null);
  await settled();
  expect([postFates.get('a')?.kind, postFates.get('from-another-phone')]).toEqual(['gone', undefined]);
});
