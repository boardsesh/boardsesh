import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AttemptStorage } from '../../../../modules/attempt-storage/src';
import type { OpenVideo } from '../../../../modules/video-intake/src/library-contract';
import { project, testCatalog } from './fixtures';
import { fakeLibrary } from './linked-phone';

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
import { movieName } from '../manifests';
import { PersonalSync } from '../personal-sync';

// Both the climber's photos and their personal storage want a new video, and one of them gets it.
const remote = new Map<string, string>();
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
let library: ReturnType<typeof fakeLibrary>;
beforeEach(() => {
  files.clear();
  remote.clear();
  library = fakeLibrary();
  library.open.mockImplementation((link: string) => ({
    opened: Promise.resolve<OpenVideo>({ uri: 'photos/' + link, durationMs: 12_000, isCopy: false }),
    onProgress: () => {},
    release: () => {},
  }));
  phoneLibrary.now = library;
});

async function phone() {
  const { catalog } = await testCatalog();
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => true,
    async () => {},
  );
  const checksum = vi.fn(async (_owner: string, uri: string) => hash(files.get(uri) ?? ''));
  const put = vi.fn(async (_owner: string, name: string, uri: string) => void remote.set(name, files.get(uri) ?? ''));
  const storage: AttemptStorage = {
    directory: async () => 'private',
    checksum,
    put,
    connect: async () => true,
    disconnect: async () => {},
    list: async () => [...remote.keys()],
    get: async (_owner, name, uri) => void files.set(uri, remote.get(name) ?? ''),
    remove: async (_owner, name) => void remote.delete(name),
  };
  const sync = new PersonalSync(archive, storage);
  archive.sync = sync;
  const film = async (name: string) => {
    files.set('cache/' + name, 'video ' + name);
    const source = {
      uri: 'cache/' + name,
      durationMs: 12_000,
      width: 720,
      height: 1280,
      recordedAt: 1_700_000_000_000,
    };
    return (await archive.importVideo(project, source, { isFilm: true })).id;
  };
  const row = async (id: string) => (await archive.list(project)).find((one) => one.id === id);
  const movies = () => [...remote.keys()].filter((name) => name.endsWith('.mp4'));
  return { archive, sync, film, row, movies, checksum, put };
}

it('stays out of personal storage while it waits, and once it is in their photos', async () => {
  const { archive, sync, film, row, movies } = await phone();
  const id = await film('take');
  await sync.connect();
  expect(movies()).toEqual([]);
  await archive.films.send();
  await sync.retry();
  expect(movies()).toEqual([]);
  expect(sync.status).toBe('current');
  expect((await row(id))?.link).toBe('here');
});

it('goes to personal storage when their photos did not take it, and only there', async () => {
  const { archive, sync, film, row, movies } = await phone();
  const id = await film('take');
  library.allows = 'denied';
  await archive.films.send();
  await sync.connect();
  expect(movies()).toEqual([movieName(id)]);
  library.allows = 'all';
  await archive.films.send();
  expect(library.save).not.toHaveBeenCalled();
  expect((await row(id))?.link).toBeUndefined();
});

it.each(['the one before it was uploading', 'it was being read'])(
  'is no lost video when it went to their photos while %s',
  async (when) => {
    const { archive, sync, film, row, movies, checksum, put } = await phone();
    const [first, second] = [await film('first'), await film('second')];
    await archive.films.keepHere({ quietly: true });
    archive.films.lend(first);
    if (when === 'it was being read') {
      const read = checksum.getMockImplementation();
      checksum.mockImplementation(async (owner, uri) => {
        const digest = await read!(owner, uri);
        if (uri.includes(second)) {
          await archive.films.send();
        }
        return digest;
      });
    } else {
      const store = put.getMockImplementation();
      put.mockImplementationOnce(async (owner, name, uri) => {
        await store!(owner, name, uri);
        await archive.films.send();
      });
    }
    await sync.connect();
    await sync.retry();
    expect(movies()).toEqual([movieName(first)]);
    expect(await row(second)).toMatchObject({ link: 'here', local: true });
    expect(sync.status).toBe('current');
    expect(library.videos.size).toBe(1);
  },
);

it('is one video when links are turned off during a save that takes long', async () => {
  const { archive, sync, film, row, movies } = await phone();
  const id = await film('take');
  await sync.connect();
  const saved = library.save.getMockImplementation();
  let keeping = Promise.resolve();
  library.save.mockImplementationOnce(async (video) => {
    keeping = archive.films.keepHere({ quietly: true });
    await sync.retry();
    return saved!(video);
  });
  await archive.films.send();
  await keeping;
  await sync.retry();
  expect(movies()).toEqual([]);
  expect((await row(id))?.link).toBe('here');
});
