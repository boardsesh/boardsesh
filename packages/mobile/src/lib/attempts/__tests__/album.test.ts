import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { testCatalog } from './fixtures';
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

let library: ReturnType<typeof fakeLibrary>;
beforeEach(() => {
  library = fakeLibrary();
  phoneLibrary.now = library;
});
afterEach(() => vi.useRealTimers());

async function phone(names: readonly string[]) {
  const { catalog, db } = await testCatalog();
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => true,
    async () => {},
  );
  const add = async (...added: string[]) => {
    added.forEach((name) => library.videos.set('ph://' + name, linked(name)));
    return archive.links.add(added.map((name) => linked(name)));
  };
  await add(...names);
  const drop = (name: string) => db.prepare('DELETE FROM sources WHERE link=?').run('ph://' + name);
  return { archive, db, add, drop };
}
const inAlbum = () => [...(library.album ?? [])].toSorted();

it('stays out of their photos until they turn it on', async () => {
  const { archive } = await phone(['one']);
  expect(await archive.album.isOn()).toBe(false);
  await archive.album.sync();
  expect(library.makeAlbum).not.toHaveBeenCalled();
  expect(library.fillAlbum).not.toHaveBeenCalled();
});

it('has every linked video, follows what comes and goes, and leaves alone what they took out', async () => {
  const { archive, add, drop } = await phone(['one', 'two']);
  await archive.album.turnOn('Boardsesh');
  expect(library.makeAlbum).toHaveBeenCalledExactlyOnceWith('Boardsesh');
  expect(await archive.album.isOn()).toBe(true);
  expect(inAlbum()).toEqual(['ph://one', 'ph://two']);

  library.album?.delete('ph://one');
  await add('three');
  drop('two');
  await archive.album.sync();
  expect(inAlbum()).toEqual(['ph://three']);
});

it('fills a large one a hundred at a time', async () => {
  const { archive } = await phone(Array.from({ length: 230 }, (_, at) => `clip-${at}`));
  await archive.album.turnOn('Boardsesh');
  expect(library.fillAlbum.mock.calls.map(([, { add }]) => add.length)).toEqual([100, 100, 30, 0]);
  expect(library.album?.size).toBe(230);
});

it('stays as it is when turned off, and goes on with the same one', async () => {
  const { archive, add } = await phone(['one']);
  await archive.album.turnOn('Boardsesh');
  await archive.album.turnOff();
  expect(await archive.album.isOn()).toBe(false);
  await add('two');
  await archive.album.sync();
  expect(inAlbum()).toEqual(['ph://one']);
  await archive.album.turnOn('Boardsesh');
  expect(library.makeAlbum).toHaveBeenCalledOnce();
  expect(inAlbum()).toEqual(['ph://one', 'ph://two']);
});

it('is off once they deleted it in their photos, and a new one starts with everything', async () => {
  const { archive } = await phone(['one']);
  await archive.album.turnOn('Boardsesh');
  library.album = null;
  await archive.album.sync();
  expect(await archive.album.isOn()).toBe(false);
  await archive.album.turnOn('Boardsesh');
  expect(library.makeAlbum).toHaveBeenCalledTimes(2);
  expect(inAlbum()).toEqual(['ph://one']);
});

it('waits without access to all photos, and catches up', async () => {
  const { archive, add } = await phone(['one']);
  await archive.album.turnOn('Boardsesh');
  await add('two');
  library.allows = 'limited';
  await archive.album.sync();
  expect(await archive.album.isOn()).toBe(true);
  expect(inAlbum()).toEqual(['ph://one']);
  library.allows = 'all';
  await archive.album.sync();
  expect(inAlbum()).toEqual(['ph://one', 'ph://two']);
});

it('stays off when the phone does not make one', async () => {
  const { archive } = await phone(['one']);
  library.makeAlbum.mockRejectedValueOnce(new Error('access'));
  await expect(archive.album.turnOn('Boardsesh')).rejects.toThrow();
  expect(await archive.album.isOn()).toBe(false);
});

it('takes several changes together, and none after the archive closed', async () => {
  const { archive } = await phone(['one']);
  await archive.album.turnOn('Boardsesh');
  library.fillAlbum.mockClear();
  vi.useFakeTimers();
  archive.album.changed();
  archive.album.changed();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(library.fillAlbum).toHaveBeenCalledOnce();
  archive.album.changed();
  archive.album.close();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(library.fillAlbum).toHaveBeenCalledOnce();
});
