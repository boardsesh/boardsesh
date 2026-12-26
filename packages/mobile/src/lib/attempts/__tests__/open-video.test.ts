import { beforeEach, expect, it, vi } from 'vitest';
import type { OpenVideo } from '../../../../modules/video-intake/src/library-contract';
import { fixture, project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, phoneLibrary } = vi.hoisted(() => ({
  files: new Map<string, number>(),
  phoneLibrary: { now: null as null | Record<string, unknown> },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get size() {
      return files.get(this.uri) ?? 0;
    }
    get exists() {
      return files.has(this.uri);
    }
  },
  Directory: class {
    exists = false;
  },
  Paths: { document: 'documents' },
}));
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
import type { PersonalSync } from '../personal-sync';

let library: ReturnType<typeof fakeLibrary>;
let finish: { resolve: (video: OpenVideo) => void; reject: (failure: Error) => void };
const release = vi.fn();
const progress = new Set<(fraction: number) => void>();
beforeEach(() => {
  files.clear();
  progress.clear();
  release.mockReset();
  library = fakeLibrary();
  library.open.mockImplementation(() => ({
    opened: new Promise<OpenVideo>((resolve, reject) => (finish = { resolve, reject })),
    onProgress: (listener: (fraction: number) => void) => progress.add(listener),
    release: () => {
      release();
      finish.reject(new VideoLibraryError('cancelled'));
    },
  }));
  phoneLibrary.now = library;
});

async function phone() {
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
  return { archive, catalog, retire: () => (isCurrent = false) };
}
async function withLink() {
  const boardPhone = await phone();
  library.videos.set('ph://one', linked('one'));
  const [saved] = await boardPhone.archive.links.add([linked('one')]);
  return { ...boardPhone, id: saved?.id ?? '' };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

it('opens a file in Boardsesh without asking the library', async () => {
  const { archive, catalog } = await phone();
  const clip = fixture({ bytes: 10 });
  await catalog.stage(clip);
  await catalog.setState(clip.id, 'ready');
  files.set(`private/${clip.id}.mp4`, 10);
  const { opened } = archive.openVideo(clip.id, { network: false });
  expect(await opened).toEqual({ uri: `private/${clip.id}.mp4`, durationMs: clip.durationMs, isCopy: false });
  expect(library.open).not.toHaveBeenCalled();
});

it('opens a link with its progress, without holding up the archive', async () => {
  const { archive, id } = await withLink();
  const opening = archive.openVideo(id, { network: true });
  const heard = vi.fn();
  opening.onProgress(heard);
  await settled();
  expect(library.open).toHaveBeenCalledWith('ph://one', { network: true });
  progress.forEach((listener) => listener(0.4));
  expect(heard).toHaveBeenCalledWith(0.4);
  // A download can take minutes.
  expect(await archive.list(project)).toEqual([]);
  const video = { uri: 'file:///photos/one', durationMs: 12_000, isCopy: false };
  finish.resolve(video);
  expect(await opening.opened).toEqual(video);
  opening.release();
  opening.release();
  expect(release).toHaveBeenCalledOnce();
});

it('looks again when a video turns out to be gone', async () => {
  const { archive, id } = await withLink();
  const { opened } = archive.openVideo(id, { network: false });
  await settled();
  library.videos.clear();
  finish.reject(new VideoLibraryError('gone'));
  await expect(opened).rejects.toMatchObject({ code: 'gone' });
  await settled();
  expect(await archive.reviewClips()).toMatchObject([{ link: 'gone' }]);
});

it('never asks the phone for one that nobody waits for any more', async () => {
  const { archive, id } = await withLink();
  const opening = archive.openVideo(id, { network: true });
  opening.release();
  await expect(opening.opened).rejects.toMatchObject({ code: 'cancelled' });
  expect(library.open).not.toHaveBeenCalled();
});

it('closes what is open when the account leaves', async () => {
  const { archive, id, retire } = await withLink();
  const { opened } = archive.openVideo(id, { network: true });
  const left = expect(opened).rejects.toMatchObject({ code: 'cancelled' });
  await settled();
  retire();
  await archive.close();
  expect(release).toHaveBeenCalledOnce();
  await left;
});

it('fetches a copy in personal storage only over an allowed network', async () => {
  const { archive, catalog } = await phone();
  const clip = fixture();
  await catalog.stage(clip);
  await catalog.setState(clip.id, 'remote');
  await expect(archive.openVideo(clip.id, { network: true }).opened).rejects.toMatchObject({ code: 'gone' });
  archive.sync = { download: async () => 'private/fetched', stop: () => {} } as unknown as PersonalSync;
  // It never got as far as their storage.
  await expect(archive.openVideo(clip.id, { network: false }).opened).rejects.toMatchObject({ code: 'gone' });
  await catalog.db.runAsync("UPDATE clips SET synced=revision,digest='digest'", []);
  await expect(archive.openVideo(clip.id, { network: false }).opened).rejects.toMatchObject({ code: 'cloud' });
  expect(await archive.openVideo(clip.id, { network: true }).opened).toMatchObject({ uri: 'private/fetched' });
  await expect(archive.openVideo('unknown', { network: true }).opened).rejects.toMatchObject({ code: 'gone' });
  archive.sync.download = async () => {
    throw new Error('no');
  };
  await expect(archive.openVideo(clip.id, { network: true }).opened).rejects.toMatchObject({ code: 'offline' });
});
