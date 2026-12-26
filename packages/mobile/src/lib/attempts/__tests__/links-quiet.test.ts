import { beforeEach, expect, it, vi } from 'vitest';
import type { LinkedVideo, VideoLink, VideoVersion } from '../../../../modules/video-intake/src/library-contract';
import { project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, phoneLibrary } = vi.hoisted(() => ({
  files: new Set<string>(),
  phoneLibrary: { now: null as null | Record<string, unknown> },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    parentDirectory = { create: () => {} };
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get exists() {
      return files.has(this.uri);
    }
    moveSync(to: { uri: string }) {
      files.delete(this.uri);
      files.add(to.uri);
      this.uri = to.uri;
    }
    delete() {
      files.delete(this.uri);
    }
  },
  Directory: class {
    exists = false;
  },
  Paths: { document: 'documents' },
}));
vi.mock('../../video-post/video-posts', () => ({
  videoPosts: { getState: () => ({ posts: [] }), subscribe: () => () => {} },
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
import { Archive } from '../archive';
import { followPosts } from '../follow-posts';
import { postLinks } from '../post-links';
import { linkPosts, markPublished } from '../published-attempt';
import { subscribeArchive } from '../changes';
import { planRemoval, removeConfirmed } from '../cleanup';

let library: ReturnType<typeof fakeLibrary>;
beforeEach(() => {
  files.clear();
  library = fakeLibrary();
  phoneLibrary.now = library;
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

async function withVideos(count: number) {
  const { catalog } = await testCatalog();
  let isCurrent = true;
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => isCurrent,
    async () => {},
  );
  const videos = Array.from({ length: count }, (_, index) => linked(String(index), {}, 1_700_000_000_000 + index));
  videos.forEach((video) => library.videos.set(video.link, video));
  const ids = (await archive.links.add(videos)).map((saved) => saved?.id ?? '');
  await archive.finishReview(ids, new Map(ids.map((id) => [id, { project, outcome: 'try' }])));
  await settled();
  return { archive, catalog, videos, ids, retire: () => (isCurrent = false) };
}
/** An iPhone hands the fields over in another order every time. */
const shuffled = (video: LinkedVideo): LinkedVideo => ({
  ...video,
  version: Object.fromEntries(Object.entries(video.version).reverse()) as VideoVersion,
});

it('writes and refreshes nothing for videos that stayed the same', async () => {
  const { archive, catalog, videos } = await withVideos(50);
  videos.forEach((video) => library.videos.set(video.link, shuffled(video)));
  const refreshed = vi.fn();
  const stop = subscribeArchive(refreshed);
  const statements = vi.spyOn(catalog.db, 'runAsync');
  await archive.links.look();
  // Nothing that plays any more, and no reason to say so again and again.
  library.videos.set('ph://0', linked('0', { width: 0 }));
  await archive.links.look();
  await archive.links.look();
  stop();
  expect(refreshed).not.toHaveBeenCalled();
  expect(statements).not.toHaveBeenCalled();
});

it('distinguishes a replacement video with the same length, dimensions and filming time', async () => {
  const { archive, videos, ids } = await withVideos(1);
  const [approved] = await archive.list(project);
  expect(await archive.links.isSame(approved)).toBe(true);
  const other = linked('replacement');
  library.videos.set(other.link, other);
  library.picked = [{ index: 0, video: other }];
  expect(await archive.links.repair(ids[0], 'repair')).toBe('done');
  const [current] = await archive.list(project);
  expect(current.version).toBe(approved.version);
  expect(current.id).toBe(approved.id);
  expect(await archive.links.isSame(approved)).toBe(false);
  expect(await archive.links.isSame(current)).toBe(true);
  expect(JSON.stringify([approved, current])).not.toContain(videos[0].link);
  expect(JSON.stringify([approved, current])).not.toContain(other.link);
  await markPublished(archive, approved, 'post', { uuid: 'another-log', angle: 45, isMirror: true });
  expect(await archive.list(project)).toMatchObject([{ postId: null, tickUuid: null, angle: 40, isMirror: false }]);
  await markPublished(archive, current, 'new-post', null);
  expect(await archive.list(project)).toMatchObject([{ postId: 'new-post' }]);
});

it.each(['same', 'replacement', 'edited'])('checks the video again after a locked save (%s)', async (change) => {
  const { archive, ids, videos } = await withVideos(1);
  const [approved] = await archive.list(project);
  const log = { uuid: 'new-log', angle: 45, isMirror: true };
  vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
  await expect(markPublished(archive, approved, 'post', log)).rejects.toThrow('locked');
  expect(await archive.list(project)).toMatchObject([{ postId: 'post', tickUuid: null }]);
  expect(JSON.stringify(postLinks.get(ids[0]))).not.toContain(videos[0].link);
  // A normal edit must not copy the provisional post into the saved payload.
  await archive.update(ids[0], { outcome: 'send' });
  if (change === 'replacement') {
    const other = linked('replacement');
    library.videos.set(other.link, other);
    library.picked = [{ index: 0, video: other }];
    expect(await archive.links.repair(ids[0], 'repair')).toBe('done');
  } else if (change === 'edited') {
    // Simulate returning to the app before the normal library refresh.
    library.videos.set(videos[0].link, linked('0', { edited: true }));
  }
  const same = change === 'same';
  if (change !== 'edited') {
    expect(await archive.list(project)).toMatchObject([{ postId: same ? 'post' : null, tickUuid: null }]);
  }
  await linkPosts(archive);
  expect(postLinks.get(ids[0])).toBeUndefined();
  expect(await archive.catalog.byIds(ids)).toMatchObject([
    same ? { postId: 'post', tickUuid: log.uuid, angle: 45 } : { postId: null, tickUuid: null, angle: 40 },
  ]);
});

it('defers an unreadable source without delaying another saved send', async () => {
  const { archive, ids, catalog } = await withVideos(2);
  const clips = await catalog.byIds(ids);
  for (const clip of clips) {
    vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
    await expect(markPublished(archive, clip, clip.id, null)).rejects.toThrow('locked');
  }
  library.look.mockResolvedValueOnce([{ state: 'unreadable' }]);
  expect(await linkPosts(archive)).toBe(false);
  expect(postLinks.ids()).toEqual([clips[0].id]);
  expect(JSON.parse((await catalog.find(clips[0].id))?.payload ?? '{}')).toMatchObject({ postId: null });
  expect(JSON.parse((await catalog.find(clips[1].id))?.payload ?? '{}')).toMatchObject({ postId: clips[1].id });
  expect(await linkPosts(archive)).toBe(true);
  expect(postLinks.ids()).toEqual([]);
  expect(JSON.parse((await catalog.find(clips[0].id))?.payload ?? '{}')).toMatchObject({ postId: clips[0].id });
});

it('retries on foreground with no queue and no change to the video', async () => {
  const { archive, ids } = await withVideos(1);
  const [approved] = await archive.list(project);
  vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
  await expect(markPublished(archive, approved, 'post', null)).rejects.toThrow('locked');
  library.look.mockClear().mockResolvedValueOnce([{ state: 'unreadable' }]);
  const stop = followPosts(archive);
  try {
    await vi.waitFor(() => expect(library.look).toHaveBeenCalledOnce());
    await settled();
    expect(postLinks.ids()).toEqual(ids);
    await archive.links.wake();
    await vi.waitFor(() => expect(postLinks.ids()).toEqual([]));
    expect(await archive.list(project)).toMatchObject([{ postId: 'post' }]);
  } finally {
    stop();
  }
});

it('remembers a foreground refresh that finishes during a failed lookup', async () => {
  const { archive, ids } = await withVideos(1);
  const [approved] = await archive.list(project);
  vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
  await expect(markPublished(archive, approved, 'post', null)).rejects.toThrow('locked');
  const lookup = Promise.withResolvers<void>();
  library.look.mockClear().mockImplementationOnce(async () => {
    await lookup.promise;
    return [{ state: 'unreadable' }];
  });
  const stop = followPosts(archive);
  try {
    await vi.waitFor(() => expect(library.look).toHaveBeenCalledOnce());
    await archive.links.wake();
    expect(postLinks.ids()).toEqual(ids);
    lookup.resolve();
    await vi.waitFor(() => expect(postLinks.ids()).toEqual([]));
    expect(await archive.list(project)).toMatchObject([{ postId: 'post' }]);
  } finally {
    lookup.resolve();
    stop();
  }
});

it('never uses a stored picture of a different library item after repair', async () => {
  const { archive, ids } = await withVideos(1);
  library.still.mockImplementationOnce(async () => {
    files.add('cache/still');
    return { uri: 'cache/still' };
  });
  expect(await archive.links.stills.get(ids[0], 0)).toBeTruthy();
  const second = linked('second');
  library.videos.set(second.link, second);
  library.picked = [{ index: 0, video: second }];
  expect(await archive.links.repair(ids[0], 'other')).toBe('done');
  expect(await archive.links.stills.get(ids[0], 0)).toBeNull();
});

it('looks again on the way back, however long the pictures take', async () => {
  const { archive, ids } = await withVideos(1);
  library.still.mockImplementation(() => new Promise(() => {}));
  await archive.links.wake();
  library.videos.clear();
  await archive.links.wake();
  const [row] = await archive.list(project);
  expect(row).toMatchObject({ id: ids[0], link: 'gone' });
});

it('gives the links of many removed videos back in one go', async () => {
  const { archive, catalog } = await withVideos(30);
  library.forget.mockClear();
  const reads = vi.spyOn(catalog.db, 'getAllAsync');
  const clips = await archive.list(project);
  await removeConfirmed(archive, await planRemoval(archive, clips.slice(0, 20), false));
  await settled();
  expect(library.forget).toHaveBeenCalledOnce();
  expect(library.forget.mock.calls[0]?.[1]).toHaveLength(20);
  expect(reads.mock.calls.length).toBeLessThan(6);
});

it('leaves a picture that is on screen where it is when another one takes its place', async () => {
  const { archive, ids } = await withVideos(1);
  const [id = ''] = ids;
  let made = 0;
  library.still.mockImplementation(async (_link, { atMs }) => {
    // The phone's own picture takes longer than a frame.
    await new Promise((resolve) => setTimeout(resolve, atMs === null ? 10 : 1));
    const uri = `cache/${(made += 1)}`;
    files.add(uri);
    return { uri };
  });
  const [, atCover] = await Promise.all([archive.links.stills.fill(), archive.links.stills.get(id, 3000)]);
  expect(files.has(atCover ?? '')).toBe(true);
  await archive.links.stills.fill();
  expect(made).toBe(2);
});

it('keeps a picture that was stored in the moment the account left', async () => {
  const { archive, catalog, ids, retire } = await withVideos(1);
  library.still.mockImplementation(async () => {
    files.add('cache/still');
    return { uri: 'cache/still' };
  });
  const write = catalog.db.runAsync.bind(catalog.db);
  vi.spyOn(catalog.db, 'runAsync').mockImplementation(async (...statement) => {
    const answer = await write(...statement);
    retire();
    return answer;
  });
  expect(await archive.links.stills.get(ids[0] ?? '', 0)).toBeNull();
  const stored = await catalog.db.getFirstAsync<{ still: string }>('SELECT still FROM sources', []);
  expect([...files]).toEqual([`documents/attempt-index/owner/${stored?.still}`]);
});

it('keeps the cut of a video that is picked again under another address', async () => {
  const { catalog } = await testCatalog();
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => true,
    async () => {},
  );
  const at = (link: string, durationMs: number) => ({ ...linked('', { durationMs }), link: link as VideoLink });
  const [saved] = await archive.links.add([at('content://media/external_primary/video/media/77', 12_000)]);
  const id = saved?.id ?? '';
  await archive.finishReview([id], new Map([[id, { project, outcome: 'try' }]]));
  await archive.update(id, { startMs: 2_000, coverMs: 3_000 });
  await archive.links.add([at('content://media/picker/0/com.android.providers.media.photopicker/media/77', 12_001)]);
  expect(await archive.list(project)).toMatchObject([{ startMs: 2_000, coverMs: 3_000, durationMs: 12_000 }]);
});

it('hears the news of the others when one row is damaged', async () => {
  const { archive, catalog, ids } = await withVideos(2);
  await catalog.db.runAsync("UPDATE clips SET payload=json_set(payload,'$.isMirror',7) WHERE id=?", [ids[0] ?? '']);
  library.videos.set('ph://0', linked('0', { durationMs: 5_000 }));
  library.videos.set('ph://1', linked('1', { durationMs: 6_000 }));
  await archive.links.look();
  const row = await catalog.db.getFirstAsync<{ length: number }>(
    "SELECT json_extract(payload,'$.durationMs') AS length FROM clips WHERE id=?",
    [ids[1] ?? ''],
  );
  expect(row?.length).toBe(6_000);
});

it('asks again when videos were picked while the phone was still answering', async () => {
  const { archive, videos } = await withVideos(1);
  library.look.mockImplementationOnce(async () => {
    await archive.links.add(videos);
    return [{ state: 'gone' }];
  });
  await archive.links.look();
  expect(await archive.list(project)).toMatchObject([{ link: 'here' }]);
});
