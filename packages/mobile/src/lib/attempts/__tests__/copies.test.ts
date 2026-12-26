import { beforeEach, expect, it, vi } from 'vitest';
import type { OpenVideo, VideoLink } from '../../../../modules/video-intake/src/library-contract';
import { fixture, project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, disk, phoneLibrary } = vi.hoisted(() => ({
  files: new Map<string, number>(),
  disk: { free: 1_000_000_000, copy: null as null | (() => void), move: null as null | (() => void) },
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
      disk.move?.();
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
  return { archive, catalog, db, id, movie, row, source, open };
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

it('keeps nothing of a video that changes meanwhile', async () => {
  const { archive, id, row, source } = await phone();
  disk.copy = () => edit(6_000);
  await expect(keepCopy(archive, id, waiting())).rejects.toMatchObject({ name: 'VideoChanged' });
  expect(await row()).not.toHaveProperty('isKept');
  expect(source()).toMatchObject({ copy: null });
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
  const { archive, id, movie, row } = await phone();
  await keepCopy(archive, id, waiting());
  files.delete(movie);
  expect(await row()).toMatchObject({ link: 'here', local: true });
  expect(await row()).not.toHaveProperty('isKept');
  expect(await archive.openVideo(id, { network: false }).opened).toMatchObject({ uri: original });
  await keepCopy(archive, id, waiting());
  expect(await row()).toMatchObject({ isKept: true });
});

it('plays from the library when the copy never got its place', async () => {
  const { archive, id, row, source } = await phone();
  disk.move = () => {
    throw new Error('no');
  };
  await expect(keepCopy(archive, id, waiting())).rejects.toThrow('no');
  expect(source()).toMatchObject({ copy: null });
  expect(await row()).toMatchObject({ link: 'here', local: true, bytes: 1 });
  expect([...files.keys()]).toEqual([original]);
});

it.each([
  { copy: 'making', size: 5_000, kept: true },
  { copy: 'making', size: 4_000, kept: false },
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
