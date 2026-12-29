import { beforeEach, vi } from 'vitest';
import { testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, phoneLibrary, phoneStorage } = vi.hoisted(() => ({
  files: new Map<string, number>(),
  phoneLibrary: { now: null as null | Record<string, unknown> },
  phoneStorage: { now: null as null | Record<string, unknown> },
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
    get parentDirectory() {
      return { create: () => {} };
    }
    async move(destination: { uri: string }) {
      this.moveSync(destination);
    }
    moveSync(destination: { uri: string }) {
      files.set(destination.uri, this.size);
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    delete() {
      files.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get exists() {
      return this.list().length > 0;
    }
    list() {
      return [...files.keys()].filter((uri) => uri.startsWith(this.uri + '/')).map((uri) => new File(uri));
    }
  }
  return { File, Directory, Paths: { cache: { uri: 'cache/' }, document: 'documents', availableDiskSpace: 2e9 } };
});
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({
  get attemptStorage() {
    return phoneStorage.now;
  },
}));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
import { Archive } from '../archive';

export { files, phoneLibrary, phoneStorage };
export let library: ReturnType<typeof fakeLibrary>;
beforeEach(() => {
  files.clear();
  library = fakeLibrary();
  phoneLibrary.now = library;
  phoneStorage.now = null;
});

export async function phone() {
  const { db, catalog } = await testCatalog();
  let isCurrent = true;
  const open = () =>
    new Archive(
      'me',
      'owner',
      'private',
      catalog,
      () => isCurrent,
      async () => {},
    );
  const archive = open();
  await archive.links.list.restore();
  return { db, catalog, archive, reopen: open, retire: () => (isCurrent = false) };
}

export const here = (...videos: ReturnType<typeof linked>[]) =>
  videos.forEach((video) => library.videos.set(video.link, video));
