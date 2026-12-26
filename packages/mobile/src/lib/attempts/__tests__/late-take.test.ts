import { beforeEach, describe, expect, it, vi } from 'vitest';
import { project, testCatalog } from './fixtures';
import { fakeLibrary } from './linked-phone';

const storage = vi.hoisted(() => ({
  files: new Map<string, string>(),
  look: vi.fn(),
  list: vi.fn(),
  interruptMove: false,
}));
vi.mock('expo-file-system', () => {
  type Part = string | { uri: string };
  const path = (parts: Part[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: Part[]) {
      this.uri = path(parts);
    }
    get name() {
      return this.uri.split('/').at(-1);
    }
    get size() {
      return storage.files.get(this.uri)?.length ?? 0;
    }
    get exists() {
      return storage.files.has(this.uri);
    }
    async text() {
      return storage.files.get(this.uri);
    }
    writeSync(contents: string) {
      storage.files.set(this.uri, contents);
    }
    delete() {
      storage.files.delete(this.uri);
    }
    moveSync(destination: File) {
      if (storage.interruptMove) {
        throw new Error('Locked');
      }
      const contents = storage.files.get(this.uri);
      if (!contents || destination.exists) {
        throw new Error('Unavailable');
      }
      destination.writeSync(contents);
      this.delete();
      this.uri = destination.uri;
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: Part[]) {
      this.uri = path(parts);
    }
    get exists() {
      return [...storage.files.keys()].some((uri) => uri.startsWith(this.uri + '/'));
    }
    create() {}
    list() {
      storage.list(this.uri);
      return [...storage.files.keys()].filter((uri) => uri.startsWith(this.uri + '/')).map((uri) => new File(uri));
    }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
const phoneLibrary = vi.hoisted(() => ({ now: null as object | null }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
vi.mock('../../share-video/look-at-video', () => ({ lookAtVideo: storage.look }));
import { Archive } from '../archive';
import { recoverLateTakes, reserveLateTake } from '../late-take';
import { pendingUploads } from '../manifests';

const when = 1700000000000;
const camera = 'file:///cache/Camera/D992E5F6-D048-42E9-91F8-55256AC26591.mov';
const another = 'file:///cache/Camera/ffa31725-8c99-4f57-a027-fc42ec430522.mp4';
const measured = { video: { width: 720, height: 1280, seconds: 12.5 } };

async function phone(key = 'owner') {
  const { db, catalog } = await testCatalog();
  return new Archive(
    key,
    key,
    'file:///private/' + key,
    catalog,
    () => true,
    async () => db.close(),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  storage.files.clear();
  storage.interruptMove = false;
  storage.look.mockResolvedValue(measured);
  storage.files.set(camera, 'first take');
  storage.files.set(another, 'second take');
});

describe('recordings finalized after an account change', () => {
  it('gives one finalized camera take to the original owner for review, without a tick or sync write', async () => {
    const original = await phone();
    const preserve = reserveLateTake(original, project, when);
    await original.close();
    expect(() => reserveLateTake(original, project, when)).toThrow();
    preserve(camera);
    preserve(another);
    expect(storage.files.has(camera)).toBe(false);
    expect(storage.files.get(another)).toBe('second take');
    expect([...storage.files.values()].join('')).not.toContain(camera);
    const other = await phone('other');
    await recoverLateTakes(other);
    expect(await other.reviewClips()).toEqual([]);
    expect(storage.look).not.toHaveBeenCalled();
    await other.close();

    const returned = await phone();
    await recoverLateTakes(returned);
    await recoverLateTakes(returned);
    expect(storage.list).toHaveBeenCalledWith('file:///private/owner/interrupted-camera');
    expect(storage.look).toHaveBeenCalledOnce();
    const clips = await returned.reviewClips();
    expect(clips).toMatchObject([{ project, outcome: null, filmedMs: when, durationMs: 12500 }]);
    expect(storage.files.get(returned.movie(clips[0].id).uri)).toBe('first take');
    expect(await returned.list(project)).toEqual([]);
    expect(await pendingUploads(returned.catalog)).toEqual([]);
    expect(storage.files.size).toBe(2);
    await returned.close();
  });

  it('still goes to their photos once they are back and put it on a climb', async () => {
    const original = await phone();
    reserveLateTake(original, project, when, { isFilm: true })(camera);
    reserveLateTake(original, project, when)(another);
    await recoverLateTakes(original);
    const clips = await original.reviewClips();
    const film = clips.find(({ id }) => storage.files.get(original.movie(id).uri) === 'first take');
    expect(clips).toHaveLength(2);
    // It has no climb yet, so it isn't among the ones that are told about.
    expect(await original.films.countWaiting()).toBe(0);
    await original.finishReview(
      clips.map(({ id }) => id),
      new Map(clips.map(({ id }) => [id, { project, outcome: 'try' as const }])),
    );
    expect(await original.films.countWaiting()).toBe(1);
    expect((await pendingUploads(original.catalog)).map(({ payload }) => JSON.parse(payload).id)).not.toContain(
      film?.id,
    );
    const library = fakeLibrary();
    library.open.mockImplementation(() => ({
      opened: Promise.resolve({ uri: 'x', durationMs: 12_500, isCopy: false }),
      onProgress: () => {},
      release: () => {},
    }));
    phoneLibrary.now = library;
    await original.films.send();
    phoneLibrary.now = null;
    expect(library.save.mock.calls.map(([{ key, takenMs }]) => [key, takenMs])).toEqual([[film?.id, when]]);
    const filed = await original.list(project);
    expect(filed.filter(({ link }) => link === 'here').map(({ id }) => id)).toEqual([film?.id]);
    expect(filed).toHaveLength(2);
    await original.close();
  });

  it('ignores non-camera assets, invalid names and unexpected paths', async () => {
    const archive = await phone();
    for (const uri of [
      camera.replace('cache/Camera', 'library'),
      camera.replace('Camera', 'ImagePicker'),
      camera.replace('Camera', 'Camera/../Camera'),
      camera.replace('mov', 'json'),
    ]) {
      storage.files.set(uri, 'original');
      reserveLateTake(archive, project, when)(uri);
      expect(storage.files.get(uri)).toBe('original');
    }
    await recoverLateTakes(archive);
    expect(storage.list).not.toHaveBeenCalled();
    await archive.close();
  });

  it('retries the first camera move only with a matching owner, UUID filename and byte count', async () => {
    const first = await phone();
    const preserve = reserveLateTake(first, project, when);
    await first.close();
    storage.interruptMove = true;
    preserve(camera);
    expect(storage.files.get(camera)).toBe('first take');
    const marker = [...storage.files.keys()].find((uri) => uri.endsWith('.json'));
    if (!marker) {
      throw new Error('No interrupted capture marker');
    }
    const saved = JSON.parse(storage.files.get(marker) ?? '{}');
    expect(saved.cameraName).toBe(camera.split('/').at(-1));
    expect(storage.files.get(marker)).not.toContain('file:///');

    const returned = await phone();
    storage.interruptMove = false;
    for (const change of [{ owner: 'other' }, { cameraName: '../' + saved.cameraName }, { bytes: 1 }]) {
      storage.files.set(marker, JSON.stringify({ ...saved, ...change }));
      await recoverLateTakes(returned);
      expect(storage.files.get(camera)).toBe('first take');
      expect(storage.look).not.toHaveBeenCalled();
    }
    storage.files.set(marker, JSON.stringify(saved));
    await recoverLateTakes(returned);
    expect(storage.files.has(camera)).toBe(false);
    expect(storage.files.has(marker)).toBe(false);
    expect(await returned.reviewClips()).toMatchObject([{ project, outcome: null, filmedMs: when }]);
    await returned.close();
  });

  it('recovers once after a decoder failure and an interrupted database-to-file move', async () => {
    const archive = await phone();
    reserveLateTake(archive, project, when)(another);
    storage.look.mockResolvedValueOnce('unreadable');
    await recoverLateTakes(archive);
    expect(await archive.reviewClips()).toEqual([]);
    storage.interruptMove = true;
    await recoverLateTakes(archive);
    expect(await archive.reviewClips()).toEqual([]);
    storage.interruptMove = false;
    await archive.recover();
    await recoverLateTakes(archive);
    expect(await archive.reviewClips()).toMatchObject([{ project, outcome: null, filmedMs: when }]);
    await archive.close();
  });

  it('replays an interrupted final rename without adding a second review item', async () => {
    const archive = await phone();
    reserveLateTake(archive, project, when)(camera);
    const { db } = archive.catalog;
    const execute = db.runAsync.bind(db);
    const updates = vi.spyOn(db, 'runAsync').mockImplementation((sql, args) => {
      if (sql.startsWith("UPDATE review SET state='ready'")) {
        throw new Error('Interrupted');
      }
      return execute(sql, args);
    });
    await recoverLateTakes(archive);
    updates.mockRestore();
    expect(await archive.reviewClips()).toEqual([]);
    await archive.recover();
    await recoverLateTakes(archive);
    expect(await archive.reviewClips()).toMatchObject([{ project, outcome: null, filmedMs: when }]);
    expect(storage.look).toHaveBeenCalledOnce();
    expect(storage.files.size).toBe(2);
    await archive.close();
  });

  it('leaves the movie with its owner if they sign out again during the probe', async () => {
    const archive = await phone();
    reserveLateTake(archive, project, when)(camera);
    storage.look.mockImplementationOnce(async () => {
      await archive.close();
      return measured;
    });
    await recoverLateTakes(archive);
    const returned = await phone();
    await recoverLateTakes(returned);
    expect(await returned.reviewClips()).toHaveLength(1);
    await returned.close();
  });
});
