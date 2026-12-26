// What a saved attempt was posted as, when the library can't be written to just then.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, project, testCatalog } from './fixtures';

const { queue } = vi.hoisted(() => ({ queue: { ids: [] as string[], listeners: new Set<() => void>() } }));
vi.mock('../../video-post/video-posts', () => ({
  videoPosts: {
    getState: () => ({
      posts: queue.ids.map((id) => ({ id, owner: 'alex', stage: { kind: 'uploading' }, earlierIds: [] })),
    }),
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
import { subscribeArchive } from '../changes';
import { followPosts } from '../follow-posts';
import { filedClips } from '../log-clips';
import { moveAttempts } from '../move-attempts';
import { versionText } from './linked-phone';
import { LibraryItem } from '../link-version';
import { createPostLinks, matchesPost, postLinks } from '../post-links';
import { markPublished } from '../published-attempt';

const LOG = { uuid: 'log-2', angle: 45, isMirror: true };
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));
const stops: (() => void)[] = [];
const follow = (archive: Archive) => stops.push(followPosts(archive));
/** The queue has something to say, as it does for every percent. */
const news = async () => {
  queue.listeners.forEach((listener) => listener());
  await settled();
};

async function library(owner = 'alex') {
  const { db, catalog } = await testCatalog();
  const archive = new Archive(
    owner,
    'owner',
    'private',
    catalog,
    () => true,
    async () => db.close(),
  );
  const clip = fixture({ tickUuid: 'log-1' });
  await catalog.stage(clip);
  await catalog.setState(clip.id, 'ready');
  /** What the library itself has, whatever is remembered next to it. */
  const written = async () => {
    const row = await catalog.find(clip.id);
    const { postId, tickUuid } = JSON.parse(row?.payload ?? '{}') as Partial<typeof clip>;
    return [postId, tickUuid];
  };
  const read = async () => (await catalog.byIds([clip.id]))[0]?.postId;
  const lock = () => vi.spyOn(archive, 'change').mockRejectedValue(new Error('locked'));
  const publish = (postId = 'post') => markPublished(archive, clip, postId, LOG);
  return { archive, catalog, clip, written, read, lock, publish };
}

beforeEach(() => {
  queue.ids = ['post'];
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  postLinks.ids().forEach((id) => postLinks.settle(id));
  postFates.renamed([...postFates.names().keys()]);
  postFates.clear();
});

describe('a video that was posted while the library was locked', () => {
  it('reads as posted at once, for every row that shows it, and can not go to another climb', async () => {
    const { archive, catalog, clip, written, read, lock, publish } = await library();
    const told = vi.fn();
    stops.push(subscribeArchive(told));
    const locked = lock();
    await expect(publish()).rejects.toThrow('locked');
    expect([await written(), await read(), told.mock.calls.length]).toEqual([[null, 'log-1'], 'post', 1]);
    locked.mockRestore();
    await expect(moveAttempts(archive, [clip.id], { ...project, climbUuid: 'other' })).rejects.toThrow();
    // Also one that is on no log: My attempts would list its video a second time.
    await archive.edit(clip.id, { postId: null, tickUuid: null });
    expect([...(await filedClips(catalog.db)).postIds]).toEqual(['post']);
  });

  it('is written down, with its log, as soon as that works', async () => {
    const { archive, clip, written, lock, publish } = await library();
    const locked = lock();
    follow(archive);
    await publish().catch(() => {});
    await news();
    expect([await written(), postLinks.ids()]).toEqual([[null, 'log-1'], [clip.id]]);
    locked.mockRestore();
    await news();
    expect([await written(), postLinks.ids()]).toEqual([['post', 'log-2'], []]);
  });

  it('is written down when the library opens again, also long after the queue forgot the post', async () => {
    const { archive, written, lock, publish } = await library();
    const locked = lock();
    await publish().catch(() => {});
    locked.mockRestore();
    queue.ids = [];
    follow(archive);
    await settled();
    expect([await written(), postLinks.ids()]).toEqual([['post', 'log-2'], []]);
  });

  it('gets the new id when it went up again meanwhile', async () => {
    const { archive, written, lock, publish } = await library();
    const locked = lock();
    await publish().catch(() => {});
    postFates.sentAgain('alex', new Map([['post', 'again']]));
    queue.ids = [];
    follow(archive);
    await settled();
    expect(postFates.newNames('alex').size).toBe(1);
    locked.mockRestore();
    await news();
    expect([await written(), postLinks.ids(), postFates.newNames('alex').size]).toEqual([['again', 'log-2'], [], 0]);
  });

  it('does not come back over a newer post of the same attempt', async () => {
    const { archive, catalog, clip, written, lock, publish } = await library();
    const locked = lock();
    await publish('before').catch(() => {});
    locked.mockRestore();
    const find = catalog.find.bind(catalog);
    let newer = Promise.resolve();
    vi.spyOn(catalog, 'find').mockImplementationOnce(async (id) => {
      const row = await find(id);
      newer = markPublished(archive, clip, 'after', LOG);
      return row;
    });
    follow(archive);
    await settled();
    await newer;
    expect([await written(), postLinks.ids()]).toEqual([['after', 'log-2'], []]);
  });

  it('is nothing to the library of another account', async () => {
    const { lock, publish } = await library();
    lock();
    await publish().catch(() => {});
    const kims = await library('kim');
    const read = vi.spyOn(kims.archive, 'run');
    follow(kims.archive);
    await settled();
    expect([read.mock.calls.length, postLinks.ids().length]).toEqual([0, 1]);
    // Nor when that one has something to write down itself.
    postLinks.keep(kims.clip.id, { owner: 'kim', postId: 'kims', log: null });
    await news();
    expect([(await kims.written())[0], postLinks.ids().length]).toEqual(['kims', 1]);
  });

  it('is forgotten with an attempt that was deleted since', async () => {
    const { archive, catalog, clip, lock, publish } = await library();
    const locked = lock();
    await publish().catch(() => {});
    locked.mockRestore();
    await catalog.db.runAsync('DELETE FROM clips WHERE id=?', [clip.id]);
    follow(archive);
    await settled();
    expect(postLinks.ids()).toEqual([]);
  });

  it('is no post any more once it was moved because its post is gone', async () => {
    const { archive, clip, written, read, lock, publish } = await library();
    const locked = lock();
    await publish().catch(() => {});
    locked.mockRestore();
    await moveAttempts(archive, [clip.id], { ...project, climbUuid: 'other' }, () => true);
    follow(archive);
    await settled();
    expect([await written(), await read(), postLinks.ids()]).toEqual([[null, null], null, []]);
  });
});

it('writes an attempt once when nothing goes wrong, also when the app closed right after', async () => {
  const { archive, clip, written, publish } = await library();
  const change = vi.spyOn(archive, 'change');
  follow(archive);
  await publish();
  await settled();
  expect([await written(), postLinks.ids(), change.mock.calls.length]).toEqual([['post', 'log-2'], [], 1]);
  postLinks.keep(clip.id, { owner: 'alex', postId: 'post', log: LOG });
  await news();
  expect([postLinks.ids(), change.mock.calls.length]).toEqual([[], 1]);
});

describe('what is kept on the phone', () => {
  const kept = new Map<string, string>();
  const open = () =>
    createPostLinks(() => ({
      getString: (key: string) => kept.get(key),
      set: (key: string, value: unknown) => void kept.set(key, String(value)),
    }));
  const link = (postId: string, owner = 'alex') => ({ owner, postId, log: LOG });
  beforeEach(() => kept.clear());

  it('is there after a restart, and only what this version can read', () => {
    open().keep('one', link('post'));
    open().keep('two', { ...link('other'), log: null });
    expect([open().get('one'), open().get('two')]).toEqual([link('post'), { ...link('other'), log: null }]);
    kept.set('links', JSON.stringify([['one', { postId: 'post' }], ['two', null], 'three']));
    expect(open().ids()).toEqual([]);
  });

  it('checks the approved item and edit after a restart without saving its address', () => {
    const libraryItem = new LibraryItem('ph://private');
    const version = versionText({ edited: true, editedAtMs: 191919199, bytes: 314159 });
    const source = libraryItem.postFingerprint('one', version);
    open().keep('one', { ...link('post'), source });
    expect(kept.get('links')).not.toMatch(/private|191919199|314159/);
    const restored = open().get('one');
    expect(restored?.source).toEqual(source);
    if (!restored) {
      throw new Error('Missing link');
    }
    expect(matchesPost(restored, 'one', { libraryItem, version })).toBe(true);
    expect(matchesPost(restored, 'one', { libraryItem, version: versionText({ edited: true }) })).toBe(true);
    expect(matchesPost(restored, 'one', { libraryItem, version: versionText({ edited: true, bytes: 42 }) })).toBe(
      false,
    );
    expect(matchesPost(restored, 'one', { libraryItem, version: versionText({ edited: true, editedAtMs: 1 }) })).toBe(
      false,
    );
    expect(matchesPost(restored, 'one', { libraryItem: new LibraryItem('ph://other'), version })).toBe(false);
    expect(matchesPost(restored, 'two', { libraryItem, version })).toBe(false);
    kept.set('links', JSON.stringify([['one', { ...restored, source: { item: source.item } }]]));
    expect(open().ids()).toEqual([]);
  });

  it('ends somewhere, and the newest stay', () => {
    const links = open();
    Array.from({ length: 501 }, (_, at) => links.keep(`attempt-${at}`, link('post')));
    expect([links.ids().length, links.get('attempt-0'), links.get('attempt-500')?.postId]).toEqual([
      500,
      undefined,
      'post',
    ]);
  });

  it('keeps a newer post of the same attempt when the one before is done', () => {
    const links = open();
    const before = link('before');
    links.keep('one', before);
    links.keep('one', link('after'));
    links.settle('one', before);
    expect(links.get('one')?.postId).toBe('after');
  });

  it('goes with a deleted account and not with another, also when a post of it is still at work', () => {
    const links = open();
    links.keep('one', link('post'));
    links.keep('two', link('post', 'kim'));
    links.forgetAccount('alex');
    links.keep('three', link('late'));
    expect([links.ids(), open().ids()]).toEqual([['two'], ['two']]);
  });
});
