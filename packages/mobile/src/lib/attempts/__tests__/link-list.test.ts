import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, phoneLibrary } = vi.hoisted(() => ({
  files: new Map<string, string>(),
  phoneLibrary: { now: null as null | Record<string, unknown> },
}));
vi.mock('expo-file-system', async () => (await import('./fake-files')).fakeFileSystem(files));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
import { Archive } from '../archive';
import { subscribeArchive } from '../changes';
import { pendingUploads } from '../manifests';

const folder = 'documents/attempt-index/owner/';
const list = folder + 'list.json';
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
let library: ReturnType<typeof fakeLibrary>;

beforeEach(() => {
  files.clear();
  library = fakeLibrary();
  library.still.mockImplementation(async () => {
    files.set('cache/still.jpg', 'picture');
    return { uri: 'cache/still.jpg' };
  });
  phoneLibrary.now = library;
});
afterEach(() => vi.useRealTimers());

/** A phone with its own database. The folder with the list and the pictures is the one that moves along. */
async function phone() {
  const { catalog } = await testCatalog();
  const open = async () => {
    const archive = new Archive(
      'me',
      'owner',
      'private',
      catalog,
      () => true,
      async () => {},
    );
    await archive.recover();
    return archive;
  };
  return { catalog, open, archive: await open() };
}

/** Two saved goes, the first one cut, and one still in review. */
async function filled() {
  const { archive } = await phone();
  const videos = [linked('one'), linked('two', { durationMs: 20_000 }), linked('three', { durationMs: 30_000 })];
  videos.forEach((video) => library.videos.set(video.link, video));
  const ids = (await archive.links.add(videos)).map((saved) => saved?.id ?? '');
  const [first, second] = ids;
  await archive.finishReview(
    [first, second],
    new Map([
      [first, { project, outcome: 'send' }],
      [second, { project, outcome: 'try' }],
    ]),
  );
  await archive.update(first, { startMs: 1_000, endMs: 11_980, coverMs: 2_000 });
  await settled();
  await archive.links.list.save();
  return { archive, ids };
}

describe('on a new phone', () => {
  it('brings back every video with its climb, result, cut and picture, and nothing of it is uploaded', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive, catalog } = await phone();
    const attempts = await archive.list(project);
    expect(attempts.map(({ id }) => id).toSorted()).toEqual(ids.slice(0, 2).toSorted());
    expect(attempts.find(({ id }) => id === ids[0])).toMatchObject({
      link: 'unmatched',
      local: false,
      outcome: 'send',
      startMs: 1_000,
      endMs: 11_980,
      coverMs: 2_000,
      bytes: 1,
    });
    expect(await archive.reviewClips()).toEqual([
      expect.objectContaining({ id: ids[2], link: 'unmatched', missing: true, durationMs: 30_000 }),
    ]);
    expect(await archive.links.countUnmatched()).toBe(3);
    expect(await archive.links.stills.get(ids[1], 0)).toContain(folder);
    expect(await pendingUploads(catalog)).toEqual([]);
  });

  it('finds them by themselves where the phone still knows the ids', async () => {
    await filled();
    const { archive } = await phone();
    await archive.links.wake();
    expect((await archive.list(project)).map(({ link }) => link)).toEqual(['here', 'here']);
    expect(await archive.links.countUnmatched()).toBe(0);
  });

  it('keeps saying they have to be found as long as an old address leads nowhere', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive } = await phone();
    await archive.links.wake();
    library.allows = 'denied';
    await archive.links.look(ids);
    expect(await archive.links.countUnmatched()).toBe(3);
  });

  it('finds them by the id that iCloud Photos gave them', async () => {
    library.sharedIds.mockImplementation(async (links) => links.map((link) => 'shared ' + link));
    await filled();
    library.videos.clear();
    const moved = linked('new-address');
    library.videos.set(moved.link, moved);
    library.fromSharedIds.mockImplementation(async (ids) =>
      ids.map((id) => (id === 'shared ph://one' ? moved.link : null)),
    );
    const { archive } = await phone();
    await archive.links.wake();
    expect(await archive.links.countUnmatched()).toBe(2);
    expect((await archive.list(project)).find(({ outcome }) => outcome === 'send')).toMatchObject({
      link: 'here',
      startMs: 1_000,
    });
  });

  it('matches picked videos, keeps the cut when this phone measures a frame less, and adds nothing else', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive } = await phone();
    const found = linked('elsewhere', { durationMs: 11_970 });
    const stranger = linked('holiday', { durationMs: 99_000 });
    library.picked = [
      { index: 0, video: stranger },
      { index: 1, video: found },
    ];
    expect(await archive.links.take('job', { onlyKnown: true })).toEqual([
      { index: 0, saved: null },
      { index: 1, saved: { id: ids[0], isRepeat: true, isBack: true } },
    ]);
    await settled();
    expect([...library.heldLinks]).toEqual([found.link]);
    const attempt = (await archive.list(project)).find(({ id }) => id === ids[0]);
    expect(attempt).toMatchObject({ link: 'here', local: true, startMs: 1_000, endMs: 11_970, durationMs: 11_970 });
    expect(await archive.links.countUnmatched()).toBe(2);
  });

  it('takes the video they point at for that attempt alone, also when it was filmed at another time', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive } = await phone();
    // Exported again, so Photos has a new time for it. It is as long as the second one too, but that is not asked.
    const found = linked('exported', { durationMs: 11_970 }, 1_800_000_000_000);
    library.picked = [{ index: 0, video: found }];
    expect(await archive.links.repair(ids[0], 'job')).toBe('done');
    const attempts = await archive.list(project);
    expect(attempts.find(({ id }) => id === ids[0])).toMatchObject({ link: 'here', startMs: 1_000, endMs: 11_970 });
    expect(attempts.find(({ id }) => id === ids[1])).toMatchObject({ link: 'unmatched', durationMs: 20_000 });
    // It has a place now, so it can't be the other one as well.
    expect(await archive.links.repair(ids[1], 'job')).toBe('taken');
    expect(await archive.links.countUnmatched()).toBe(2);
  });

  it.each([null, 1_700_000_000_000])('learns when it was filmed only if nobody knew (%s)', async (before) => {
    const { archive } = await phone();
    const [saved] = await archive.links.add([linked('old', {}, before)]);
    library.picked = [{ index: 0, video: linked('exported', {}, 1_800_000_000_000) }];
    expect(await archive.links.repair(saved?.id ?? '', 'job')).toBe('done');
    expect((await archive.reviewClips())[0].filmedMs).toBe(before ?? 1_800_000_000_000);
  });

  it('never gives a video to another attempt that it looks like', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive } = await phone();
    library.picked = [{ index: 0, video: linked('of-the-second', { durationMs: 20_000 }) }];
    expect(await archive.links.repair(ids[0], 'job')).toBe('different');
    expect(await archive.links.countUnmatched()).toBe(3);
    expect(await archive.links.repair(ids[0], 'job', { evenDifferent: true })).toBe('done');
    const attempts = await archive.list(project);
    // Another video, so where the old one was cut says nothing.
    expect(attempts.find(({ id }) => id === ids[0])).toMatchObject({ link: 'here', startMs: 0, endMs: 20_000 });
    expect(attempts.find(({ id }) => id === ids[1])?.link).toBe('unmatched');
  });

  it('repairs a video that comes back through a normal import, instead of adding it twice', async () => {
    const { ids } = await filled();
    library.videos.clear();
    const { archive } = await phone();
    await archive.links.add([linked('elsewhere'), linked('new', { durationMs: 5_000 })]);
    expect(await archive.reviewClips()).toHaveLength(2);
    expect((await archive.list(project)).find(({ id }) => id === ids[0])?.link).toBe('here');
  });
});

describe('writing the list', () => {
  it('waits for a quiet moment after a change, and leaves the file alone when nothing in it changed', async () => {
    const { archive, ids } = await filled();
    const stop = subscribeArchive(archive.links.list.changed);
    vi.useFakeTimers();
    await archive.update(ids[0], { outcome: 'try' });
    await archive.update(ids[0], { outcome: 'send' });
    const before = files.get(list);
    files.set(list, 'touched');
    await vi.advanceTimersByTimeAsync(2_000);
    stop();
    // Try and send again is another revision, and the same list.
    expect(files.get(list)).toBe('touched');
    files.set(list, before ?? '');
    await archive.update(ids[0], { outcome: 'try' });
    await archive.links.list.save();
    expect(files.get(list)).not.toBe(before);
  });

  it('forgets a removed video, so it does not come back on a new phone', async () => {
    const { archive, ids } = await filled();
    await archive.discardReview(ids[2]);
    await archive.links.list.save();
    expect(await (await phone()).archive.reviewClips()).toEqual([]);
  });

  it('is read once, so an old list never brings back what was removed on this phone', async () => {
    const { catalog, open, archive } = await phone();
    const video = linked('one');
    library.videos.set(video.link, video);
    const [saved] = await archive.links.add([video]);
    await settled();
    await archive.links.list.save();
    const old = files.get(list) ?? '';
    await archive.discardReview(saved?.id ?? '');
    files.set(list, old);
    const again = await open();
    expect(await again.reviewClips()).toEqual([]);
    expect(await catalog.setting('linkList')).toBe('yes');
  });

  it('writes nothing for a climber without linked videos', async () => {
    const { archive } = await phone();
    await archive.links.list.save();
    expect(files.size).toBe(0);
  });
});

describe('a list that is not as expected', () => {
  it('leaves one of a newer app and its pictures alone', async () => {
    const newer = JSON.stringify({ format: 2, videos: {} });
    files.set(list, newer);
    files.set(folder + 'a.1.jpg', 'picture');
    const { archive, open } = await phone();
    await archive.links.wake();
    await archive.links.list.save();
    expect(files.get(list)).toBe(newer);
    expect(files.has(folder + 'a.1.jpg')).toBe(true);
    // An update that can read it still gets its turn.
    files.delete(list);
    const updated = await open();
    expect(updated.links.list.isOurs).toBe(true);
  });

  it('leaves one alone that a newer app wrote before this one came back', async () => {
    const { archive, open, catalog } = await phone();
    const video = linked('one');
    library.videos.set(video.link, video);
    await archive.links.add([video]);
    await settled();
    await archive.links.list.save();
    // This phone read its own list long ago, so only the write still finds it.
    expect(await catalog.setting('linkList')).toBe('yes');
    const newer = JSON.stringify({ format: 2, videos: [{ more: 'than we know' }] });
    files.set(list, newer);
    const rolledBack = await open();
    await rolledBack.links.add([linked('two', { durationMs: 20_000 })]);
    await settled();
    await rolledBack.links.list.save();
    expect(files.get(list)).toBe(newer);
    expect(await rolledBack.reviewClips()).toHaveLength(2);
  });

  it('takes the one that waits next to it when a write was cut off', async () => {
    await filled();
    files.set(list + '.new', files.get(list) ?? '');
    files.set(list, '{"format":1,"vid');
    expect(await (await phone()).archive.links.countUnmatched()).toBe(3);
  });

  it('skips a damaged video and never takes a path from it', async () => {
    const { ids } = await filled();
    const stored = JSON.parse(files.get(list) ?? '') as { format: number; videos: Record<string, unknown>[] };
    stored.videos[0].clip = '{"id":';
    stored.videos[1].still = '../../secrets.jpg';
    files.set(list, JSON.stringify(stored));
    const { archive, catalog } = await phone();
    expect((await archive.list(project)).map(({ id }) => id)).toEqual([ids[1]]);
    expect(await catalog.db.getFirstAsync('SELECT still FROM sources WHERE id=?', [ids[1]])).toEqual({ still: null });
  });

  it('leaves an address of Android behind, where the same number is another video', async () => {
    const { archive } = await phone();
    const video = { ...linked('one'), link: 'content://media/external_primary/video/media/77' as never };
    await archive.links.add([video]);
    await archive.links.list.save();
    const { catalog } = await phone();
    expect(await catalog.db.getAllAsync('SELECT link,state FROM sources', [])).toEqual([
      { link: null, state: 'unmatched' },
    ]);
  });
});
