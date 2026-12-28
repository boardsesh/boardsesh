import { beforeEach, expect, it, vi } from 'vitest';
import type { OpenVideo, VideoLink } from '../../../../modules/video-intake/src/library-contract';
import { fixture, project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, disk, phoneLibrary } = vi.hoisted(() => ({
  files: new Map<string, number>(),
  disk: {
    free: 1_000_000_000,
    copy: null as null | (() => void),
    move: null as null | ((from: string) => void),
  },
  phoneLibrary: { now: null as null | Record<string, unknown> },
}));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get name() {
      return this.uri.split('/').at(-1) ?? '';
    }
    get size() {
      return files.get(this.uri) ?? 0;
    }
    get exists() {
      return files.has(this.uri);
    }
    async copy(to: File) {
      disk.copy?.();
      files.set(to.uri, this.size);
    }
    async move(to: File) {
      disk.move?.(this.uri);
      files.set(to.uri, this.size);
      files.delete(this.uri);
      this.uri = to.uri;
    }
    delete() {
      files.delete(this.uri);
    }
  }
  return {
    File,
    Directory: class {
      exists = true;
      list = () => [...files.keys()].map((uri) => new File(uri));
    },
    Paths: {
      document: 'documents',
      get availableDiskSpace() {
        return disk.free;
      },
    },
  };
});
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
import { VideoLibraryError } from '../../../../modules/video-intake/src/library';
import { Archive } from '../archive';
import { linkPosts, markPublished } from '../published-attempt';
import { playableAttempts } from '../playable-attempts';
import { planRemoval, removeConfirmed } from '../cleanup';
import { copySizes, dropCopy, keepCopy } from '../copies';

const original = 'file:///photos/one';
let library: ReturnType<typeof fakeLibrary>;
const release = vi.fn();
beforeEach(() => {
  files.clear();
  Object.assign(disk, { free: 1_000_000_000, copy: null, move: null });
  release.mockReset();
  files.set(original, 5_000);
  library = fakeLibrary();
  library.open.mockImplementation(() => ({
    opened: Promise.resolve<OpenVideo>({ uri: original, durationMs: 12_000, isCopy: false }),
    onProgress: () => {},
    release,
  }));
  phoneLibrary.now = library;
});

const waiting = (signal = new AbortController().signal) => ({ signal, onProgress: () => {} });
async function phone() {
  const { catalog, db } = await testCatalog();
  const open = () =>
    new Archive(
      'me',
      'owner',
      'private',
      catalog,
      () => true,
      async () => {},
    );
  const archive = open();
  library.videos.set('ph://one', linked('one'));
  const [saved] = await archive.links.add([linked('one')]);
  const id = saved?.id ?? '';
  await archive.finishReview([id], new Map([[id, { project, outcome: 'send' }]]));
  const movie = `private/${id}.mp4`;
  const row = async () => (await archive.list(project))[0];
  const source = () => db.prepare('SELECT copy,copyVersion FROM sources').get();
  /** What the phone says when the climber is asked whether to delete everything on the list. */
  const plan = async () => {
    const shown = await archive.list(project);
    return { shown, plan: await planRemoval(archive, shown) };
  };
  return { archive, catalog, db, id, movie, row, source, open, plan };
}
const edit = (durationMs: number) => library.videos.set('ph://one', linked('one', { durationMs, edited: true }));

it('keeps a copy that plays from Boardsesh, and gives its space back', async () => {
  const { archive, id, movie, row } = await phone();
  expect(archive.uri(id)).toBeNull();
  await keepCopy(archive, id, waiting());
  expect(library.open).toHaveBeenLastCalledWith('ph://one' as VideoLink, { network: true });
  expect(await row()).toMatchObject({ isKept: true, local: true, bytes: 5_000 });
  expect(archive.uri(id)).toBe(movie);
  expect([...files.keys()]).toEqual([original, movie]);
  expect(await archive.usage()).toMatchObject([{ localBytes: 5_000 }]);

  await dropCopy(archive, id);
  expect(library.open).toHaveBeenLastCalledWith('ph://one' as VideoLink, { network: false });
  expect(await row()).not.toHaveProperty('isKept');
  expect(await row()).toMatchObject({ link: 'here', local: true, bytes: 1 });
  expect([...files.keys()]).toEqual([original]);
  expect(release).toHaveBeenCalledTimes(2);
});

it('finds a missing slow-motion original by its listing after keeping a normal-speed copy', async () => {
  const { archive } = await phone();
  const slow = linked('slow', { durationMs: 42_000 });
  library.videos.set(slow.link, slow);
  const [saved] = await archive.links.add([slow]);
  const [{ id, sourceRevision }] = await archive.reviewClips();
  expect(saved?.id).toEqual(id);
  const accepted = { project, outcome: 'send' as const, playbackMs: 12_000, trimRevision: sourceRevision };
  await archive.finishReview([id], new Map([[id, accepted]]));
  await keepCopy(archive, id, waiting());
  library.videos.delete(slow.link);
  await archive.links.look([id]);
  const again = linked('elsewhere', { ...slow.version, durationMs: 42_001 });
  library.videos.set(again.link, again);
  expect(await archive.links.add([again])).toMatchObject([{ id, isBack: true }]);
  expect(await archive.catalog.byIds([id])).toMatchObject([{ isKept: true, durationMs: 12_000 }]);
  await dropCopy(archive, id);
  const [restored] = await archive.catalog.byIds([id]);
  expect(restored).toMatchObject({ durationMs: 12_000, endMs: 12_000 });
  expect(restored.isResetByEdit).toBeUndefined();
});

it('invalidates an approval after replacing a kept copy at the same path', async () => {
  const { archive, id, row } = await phone();
  await keepCopy(archive, id, waiting());
  const approved = await row();
  await archive.update(id, { outcome: 'try' });
  expect(await archive.links.isSame(approved)).toBe(true);
  const replacement = linked('other');
  library.videos.set(replacement.link, replacement);
  library.picked = [{ index: 0, video: replacement }];
  expect(await archive.links.repair(id, 'repair')).toBe('done');
  expect(await archive.links.isSame(approved)).toBe(true);
  await dropCopy(archive, id);
  await keepCopy(archive, id, waiting());
  expect(await row()).toMatchObject({ bytes: approved.bytes, version: approved.version, isKept: true });
  expect(await archive.links.isSame(approved)).toBe(false);
});

it('does not give a new copy a queued post while recovering the library', async () => {
  const { archive, id, row } = await phone();
  await keepCopy(archive, id, waiting());
  vi.spyOn(archive, 'change').mockRejectedValueOnce(new Error('locked'));
  await expect(markPublished(archive, await row(), 'post', null)).rejects.toThrow('locked');
  expect((await row()).postId).toBe('post');
  await dropCopy(archive, id);
  await keepCopy(archive, id, waiting());
  expect((await row()).postId).toBeNull();
  await linkPosts(archive);
  expect((await row()).postId).toBeNull();
});

it('a damaged copy needs approval of the original before posting', async () => {
  const { archive, id, row, movie } = await phone();
  await keepCopy(archive, id, waiting());
  const approved = await row();
  files.set(movie, 10);
  expect(await archive.links.isSame(approved)).toBe(false);
  const [fallback] = await archive.run(() => playableAttempts(archive, [id]));
  expect(fallback.isKept).toBeUndefined();
  expect(await archive.links.isSame(fallback)).toBe(true);
  await markPublished(archive, fallback, 'posted', null);
  expect(await row()).toMatchObject({ postId: 'posted' });
});

it('leaves the copy and its trim as they were when the video changes, until it is made anew', async () => {
  const { archive, id, movie, row } = await phone();
  await keepCopy(archive, id, waiting());
  await archive.update(id, { startMs: 2_000, endMs: 9_000, coverMs: 3_000 });
  const { version } = (await row()) ?? {};
  edit(6_000);
  files.set(original, 3_000);
  await archive.links.look();
  expect(await row()).toMatchObject({ isCopyOld: true, durationMs: 12_000, startMs: 2_000, version });

  await keepCopy(archive, id, waiting());
  const renewed = await row();
  expect(renewed).toMatchObject({ isKept: true, durationMs: 6_000, startMs: 0, endMs: 6_000, bytes: 3_000 });
  expect(renewed).not.toHaveProperty('isCopyOld');
  expect(files.get(movie)).toBe(3_000);
});

it('goes by the video in the library again once the old copy is gone', async () => {
  const { archive, id, row } = await phone();
  await keepCopy(archive, id, waiting());
  await archive.update(id, { startMs: 2_000, coverMs: 3_000 });
  edit(6_000);
  await archive.links.look();
  await dropCopy(archive, id);
  expect(await row()).toMatchObject({ durationMs: 6_000, startMs: 0, endMs: 6_000, bytes: 1 });
});

it('gets the new version when they edit it during a long download', async () => {
  const { archive, id, row } = await phone();
  const download = Promise.withResolvers<OpenVideo>();
  library.open.mockReturnValueOnce({ opened: download.promise, onProgress: () => {}, release });
  await archive.update(id, { startMs: 2_000, endMs: 9_000, coverMs: 3_000 });
  const keeping = keepCopy(archive, id, waiting());
  await vi.waitFor(() => expect(library.open).toHaveBeenCalledOnce());
  edit(6_000);
  download.resolve({ uri: 'file:///photos/before', durationMs: 12_000, isCopy: false });
  await keeping;
  expect(library.open).toHaveBeenCalledTimes(2);
  expect(await row()).toMatchObject({ isKept: true, durationMs: 6_000, startMs: 0, endMs: 6_000, bytes: 5_000 });
  expect(await row()).not.toHaveProperty('isCopyOld');
});

it('keeps nothing of a video that changes meanwhile', async () => {
  const { archive, id, row, source } = await phone();
  disk.copy = () => edit(6_000);
  await expect(keepCopy(archive, id, waiting())).rejects.toMatchObject({ name: 'VideoChanged' });
  expect(await row()).not.toHaveProperty('isKept');
  expect(source()).toMatchObject({ copy: null });
  expect([...files.keys()]).toEqual([original]);
});

it('keeps nothing when the phone can no longer say which video it is', async () => {
  const { archive, id, row } = await phone();
  disk.copy = () => library.look.mockResolvedValue([{ state: 'unreadable' }]);
  await expect(keepCopy(archive, id, waiting())).rejects.toMatchObject({ code: 'unreadable' });
  expect(await row()).not.toHaveProperty('isKept');
  expect([...files.keys()]).toEqual([original]);
});

it('says so when there is no room, and stops when asked', async () => {
  const { archive, id } = await phone();
  disk.free = 4_000;
  await expect(keepCopy(archive, id, waiting())).rejects.toMatchObject({ code: 'full' });
  disk.free = 1_000_000_000;
  const controller = new AbortController();
  disk.copy = () => controller.abort();
  await expect(keepCopy(archive, id, waiting(controller.signal))).rejects.toMatchObject({ code: 'cancelled' });
  expect([...files.keys()]).toEqual([original]);
});

it('never gives up a copy whose original is gone', async () => {
  const { archive, id, movie } = await phone();
  await keepCopy(archive, id, waiting());
  library.open.mockImplementation(() => {
    const opened = Promise.reject(new VideoLibraryError('gone'));
    return { opened, onProgress: () => {}, release };
  });
  await expect(dropCopy(archive, id)).rejects.toMatchObject({ code: 'gone' });
  expect(files.has(movie)).toBe(true);
  // One that is only in iCloud is not gone.
  library.open.mockImplementation(() => {
    const opened = Promise.reject(new VideoLibraryError('cloud'));
    return { opened, onProgress: () => {}, release };
  });
  expect(await copySizes(archive, [id])).toEqual({ bytes: 0, inCloud: 1 });
  await dropCopy(archive, id);
  expect(files.has(movie)).toBe(false);
});

it('is a link again when its copy got lost', async () => {
  const { archive, id, movie, row, source } = await phone();
  await keepCopy(archive, id, waiting());
  await archive.update(id, { startMs: 2_000, endMs: 9_000, coverMs: 3_000 });
  const approved = await row();
  edit(6_000);
  await archive.links.look();
  files.delete(movie);
  // It follows the edit that the copy kept out, also for whoever still has the row from before.
  expect(approved && (await archive.links.isSame(approved))).toBe(false);
  expect(await row()).toMatchObject({ link: 'here', local: true, durationMs: 6_000, startMs: 0, endMs: 6_000 });
  expect(await row()).not.toHaveProperty('isKept');
  expect(source()).toMatchObject({ copy: null });
  expect(await archive.openVideo(id, { network: false }).opened).toMatchObject({ uri: original });
  await keepCopy(archive, id, waiting());
  expect(await row()).toMatchObject({ isKept: true });
});

it('finds out from the list alone that a copy got lost', async () => {
  const { archive, id, movie, row, source } = await phone();
  await keepCopy(archive, id, waiting());
  files.delete(movie);
  expect(await row()).not.toHaveProperty('isKept');
  expect(source()).toMatchObject({ copy: null });
});

it('can not have changed as long as there is a copy, also when the phone does not answer', async () => {
  const { archive, id, row } = await phone();
  const link = await row();
  await keepCopy(archive, id, waiting());
  const copy = await row();
  library.look.mockRejectedValue(new Error('no answer'));
  expect(copy && (await archive.links.isSame(copy))).toBe(true);
  await dropCopy(archive, id);
  await expect(archive.links.isSame(link ?? fixture())).rejects.toMatchObject({ code: 'unreadable' });
  library.look.mockResolvedValue([{ state: 'unreadable' }]);
  await expect(archive.links.isSame(link ?? fixture())).rejects.toMatchObject({ code: 'unreadable' });
});

it('leaves nothing behind of an update that was cut off', async () => {
  const { archive, id, movie, plan } = await phone();
  const earlier = movie.replace('.mp4', '.earlier');
  files.set(earlier, 4_000);
  await keepCopy(archive, id, waiting());
  expect([...files.keys()]).toEqual([original, movie]);
  files.set(earlier, 4_000);
  await removeConfirmed(archive, (await plan()).plan);
  expect([...files.keys()]).toEqual([original]);
});

it('plays from the library when the copy never got its place', async () => {
  const { archive, id, movie, row, source } = await phone();
  // What an update left behind once must not pass for a copy now.
  files.set(movie.replace('.mp4', '.earlier'), 4_000);
  disk.move = (from) => {
    if (from.includes('.transfer-')) {
      throw new Error('no');
    }
  };
  await expect(keepCopy(archive, id, waiting())).rejects.toThrow('no');
  expect(source()).toMatchObject({ copy: null });
  expect(await row()).toMatchObject({ link: 'here', local: true, bytes: 1 });
  expect([...files.keys()]).toEqual([original]);
});

it.each(['.transfer-', '.mp4'])('has the old copy when a move fails halfway an update (%s)', async (name) => {
  const { archive, id, movie, row } = await phone();
  await keepCopy(archive, id, waiting());
  edit(6_000);
  files.set(original, 3_000);
  disk.move = (from) => {
    if (from.includes(name)) {
      library.videos.delete('ph://one');
      throw new Error('no');
    }
  };
  await expect(keepCopy(archive, id, waiting())).rejects.toThrow('no');
  await archive.links.look();
  expect(await row()).toMatchObject({ isKept: true, link: 'gone', local: true, durationMs: 12_000, bytes: 5_000 });
  expect(archive.uri(id)).toBe(movie);
  expect(files.get(movie)).toBe(5_000);
});

it.each([
  { when: 'before the new one was there', now: null },
  { when: 'before it was written down', now: 3_000 },
])('has the old copy back after an app that was closed $when', async ({ now }) => {
  const { archive, db, id, movie, row, open } = await phone();
  await keepCopy(archive, id, waiting());
  db.prepare("UPDATE sources SET copy='making'").run();
  files.set(movie.replace('.mp4', '.earlier'), 5_000);
  files.delete(movie);
  if (now !== null) {
    files.set(movie, now);
  }
  library.videos.delete('ph://one');
  await open().recover();
  expect(await row()).toMatchObject({ isKept: true, bytes: 5_000 });
  expect([...files]).toEqual([
    [original, 5_000],
    [movie, 5_000],
  ]);
});

it('keeps a first copy that was complete, also when the video is gone by the next start', async () => {
  const { db, id, movie, row, open } = await phone();
  db.prepare("UPDATE sources SET copy='making',state='gone'").run();
  files.set(movie, 5_000);
  await open().recover();
  expect(await row()).toMatchObject({ id, isKept: true, link: 'gone', local: true, bytes: 5_000 });
});

it('clears the old copy of an update that was done', async () => {
  const { archive, id, movie, open } = await phone();
  await keepCopy(archive, id, waiting());
  files.set(movie.replace('.mp4', '.earlier'), 4_000);
  await open().recover();
  expect([...files.keys()]).toEqual([original, movie]);
});

it.each([
  { when: 'is still there', isLastCopy: false },
  { when: 'was deleted while the list was open', isLastCopy: true },
  { when: 'can not be asked for', isLastCopy: true },
])('says that a copy is the last one unless the video in their photos is certain: it $when', async (one) => {
  const { archive, id, movie, plan } = await phone();
  await keepCopy(archive, id, waiting());
  if (one.when.startsWith('was')) {
    library.videos.delete('ph://one');
  } else if (one.when.startsWith('can')) {
    library.look.mockRejectedValue(new Error('no answer'));
  }
  const { plan: planned } = await plan();
  expect(planned).toMatchObject([{ id, isLastCopy: one.isLastCopy, isElsewhere: !one.isLastCopy }]);
  await removeConfirmed(archive, planned);
  expect(files.has(movie)).toBe(false);
});

it.each([
  { copy: 'making', size: 5_000, kept: true },
  { copy: 'making', size: null, kept: false },
  { copy: 'removing', size: 5_000, kept: false },
  { copy: 'removing', size: null, kept: false },
])('ends what an app that was closed had begun: $copy with $size bytes', async ({ copy, size, kept }) => {
  const { archive, db, id, movie, open } = await phone();
  await keepCopy(archive, id, waiting());
  db.prepare('UPDATE sources SET copy=?').run(copy);
  files.delete(movie);
  if (size !== null) {
    files.set(movie, size);
  }
  const next = open();
  await next.recover();
  const [row] = await next.list(project);
  expect(row).toMatchObject({ link: 'here', local: true, bytes: kept ? 5_000 : 1 });
  expect(row?.isKept).toBe(kept || undefined);
  expect(files.has(movie)).toBe(kept);
});

it('removes a copy along with its video, and leaves an ordinary recording alone', async () => {
  const { archive, catalog, id, movie } = await phone();
  const clip = fixture({ bytes: 10 });
  await catalog.stage(clip);
  await catalog.setState(clip.id, 'ready');
  files.set(`private/${clip.id}.mp4`, 10);
  await expect(keepCopy(archive, clip.id, waiting())).rejects.toMatchObject({ code: 'gone' });
  await expect(dropCopy(archive, clip.id)).rejects.toMatchObject({ code: 'gone' });
  expect(files.has(`private/${clip.id}.mp4`)).toBe(true);
  await keepCopy(archive, id, waiting());
  expect(files.has(movie)).toBe(true);
});
