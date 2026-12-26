import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoLink } from '../../../../modules/video-intake/src/library-contract';
import { project, testCatalog } from './fixtures';
import { fakeLibrary, linked } from './linked-phone';

const { files, phoneLibrary } = vi.hoisted(() => ({
  files: new Map<string, number>(),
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
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return phoneLibrary.now;
  },
}));
import { Archive } from '../archive';
import { subscribeArchive } from '../changes';
import { planRemoval, removeConfirmed } from '../cleanup';
import { filedClips } from '../log-clips';
import { pendingUploads } from '../manifests';

const stills = 'documents/attempt-index/owner/';
let library: ReturnType<typeof fakeLibrary>;
beforeEach(() => {
  files.clear();
  library = fakeLibrary();
  phoneLibrary.now = library;
});

async function phone() {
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
type Phone = Awaited<ReturnType<typeof phone>>;
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const here = (...videos: ReturnType<typeof linked>[]) =>
  videos.forEach((video) => library.videos.set(video.link, video));

/** One linked video, saved as an attempt. */
async function attempt({ archive }: Phone, name = 'one', outcome: 'send' | 'try' = 'try') {
  const video = linked(name);
  here(video);
  const [saved] = await archive.links.add([video]);
  const id = saved?.id ?? '';
  await archive.finishReview([id], new Map([[id, { project, outcome }]]));
  await settled();
  return id;
}

describe('bringing links in', () => {
  it('saves 300 of them at once, with one refresh and nothing in personal storage', async () => {
    const { archive, catalog } = await phone();
    const statements = vi.spyOn(catalog.db, 'runAsync');
    const refreshed = vi.fn();
    const stop = subscribeArchive(refreshed);
    const videos = Array.from({ length: 300 }, (_, index) => linked(String(index), {}, 1_700_000_000_000 + index));
    const saved = await archive.links.add(videos);
    expect(refreshed).toHaveBeenCalledOnce();
    expect(statements.mock.calls.length).toBeLessThan(10);
    stop();
    const clips = await archive.reviewClips();
    expect(clips.map(({ id }) => id)).toEqual(saved.map((one) => one?.id));
    expect(clips[0]).toMatchObject({ link: 'here', durationMs: 12_000, filmedMs: 1_700_000_000_000 });
    expect(clips[0].missing).toBeUndefined();
    await archive.finishReview([clips[0].id], new Map([[clips[0].id, { project, outcome: 'try' }]]));
    expect(await pendingUploads(catalog)).toEqual([]);
  });

  it('knows a video it has, also under its other address, and brings it back when that one works', async () => {
    const { archive, catalog } = await phone();
    const at = (link: string) => ({ ...linked(''), link: link as VideoLink });
    const saved = at('content://media/external_primary/video/media/77');
    const picked = at('content://media/picker/0/com.android.providers.media.photopicker/media/77');
    const inCloud = at('content://media/picker/0/com.example.cloud/media/77');
    const [first] = await archive.links.add([saved]);
    expect(await archive.links.add([picked, picked, inCloud])).toEqual([
      { id: first?.id, isRepeat: true },
      { id: first?.id, isRepeat: true },
      { id: expect.any(String), isRepeat: false },
    ]);
    // The phone lost the old address.
    here(picked);
    await archive.links.look([first?.id ?? '']);
    expect((await archive.reviewClips())[0]).toMatchObject({ link: 'gone', missing: true });
    await archive.links.add([picked]);
    const [row] = await catalog.db.getAllAsync('SELECT link,state FROM sources WHERE id=?', [first?.id ?? '']);
    expect(row).toEqual({ link: picked.link, state: 'here' });
  });

  it('leaves out what nobody can play, and brings in the rest', async () => {
    const { archive } = await phone();
    const saved = await archive.links.add([linked('a', { durationMs: 0 }), linked('b', {}, null)]);
    expect(saved).toEqual([null, { id: expect.any(String), isRepeat: false }]);
    expect(await archive.reviewClips()).toMatchObject([{ filmedMs: null }]);
  });

  it('does not link a video it has a copy of, and does not copy one it has a link to', async () => {
    const { archive } = await phone();
    const filmedAt = 1_700_000_000_000;
    const film = { uri: 'cache/picked', durationMs: 12_000, width: 720, height: 1280, recordedAt: filmedAt };
    files.set(film.uri, 4096);
    const copy = await archive.importForReview(film);
    // The phone and our own reader round differently.
    const [again, other] = await archive.links.add([
      linked('same', { durationMs: 12_030 }, filmedAt + 400),
      linked('other', { durationMs: 9000 }, filmedAt + 60_000),
    ]);
    expect(again).toEqual({ id: copy.id, isRepeat: true });
    expect(other?.isRepeat).toBe(false);
    files.set(film.uri, 5000);
    const otherFilm = { ...film, durationMs: 9010, recordedAt: filmedAt + 60_300 };
    expect(await archive.findRecording(otherFilm)).toBe(other?.id);
    expect(await archive.findRecording({ ...otherFilm, durationMs: 9400 })).toBe(null);
    // One that left Photos can come back as a copy.
    await archive.links.look([other?.id ?? '']);
    expect(await archive.findRecording(otherFilm)).toBe(null);
  });

  it('answers in the order of the pick and gives back what it did not save', async () => {
    const { archive } = await phone();
    library.picked = [
      { index: 0, reason: 'cloud' },
      { index: 1, video: linked('broken', { width: 0 }) },
      { index: 2, video: linked('good') },
    ];
    expect(await archive.links.take('job')).toEqual([
      { index: 0, reason: 'cloud' },
      { index: 1, saved: null },
      { index: 2, saved: { id: expect.any(String), isRepeat: false } },
    ]);
    await settled();
    expect([...library.heldLinks]).toEqual(['ph://good']);
  });

  it('never gives back a link that is on its way in', async () => {
    const { archive } = await phone();
    library.picked = [{ index: 0, video: linked('new') }];
    let arrive = () => {};
    library.link.mockImplementationOnce(async () => {
      library.heldLinks.add('ph://new');
      await new Promise<void>((resolve) => (arrive = resolve));
      return library.picked;
    });
    const taking = archive.links.take('job');
    await settled();
    const waking = archive.links.wake();
    await settled();
    arrive();
    await Promise.all([taking, waking]);
    expect([...library.heldLinks]).toEqual(['ph://new']);
  });
});

describe('what the phone says later', () => {
  it('writes and refreshes nothing when all of them stayed the same', async () => {
    const { archive } = await phone();
    here(linked('a'), linked('b'));
    await archive.links.add([linked('a'), linked('b')]);
    const refreshed = vi.fn();
    const stop = subscribeArchive(refreshed);
    await archive.links.look();
    stop();
    expect(library.look).toHaveBeenCalledWith(['ph://a', 'ph://b']);
    expect(refreshed).not.toHaveBeenCalled();
  });

  it('keeps the attempt of a video that is gone, and shows it again when it is back', async () => {
    const boardPhone = await phone();
    const { archive, catalog } = boardPhone;
    const id = await attempt(boardPhone);
    library.videos.clear();
    await archive.links.wake();
    expect(await archive.list(project)).toMatchObject([{ id, link: 'gone', local: false }]);
    expect((await catalog.find(id))?.state).toBe('ready');
    library.allows = 'denied';
    await archive.links.wake();
    expect(await archive.list(project)).toMatchObject([{ id, link: 'access', local: false }]);
    library.allows = 'all';
    here(linked('one'));
    await archive.links.wake();
    expect(await archive.list(project)).toMatchObject([{ id, link: 'here', local: true }]);
  });

  it('changes nothing when the phone does not know', async () => {
    const boardPhone = await phone();
    await attempt(boardPhone);
    library.look.mockResolvedValue([{ state: 'unreadable' }]);
    await boardPhone.archive.links.wake();
    expect(await boardPhone.archive.list(project)).toMatchObject([{ link: 'here' }]);
  });

  it('follows an edit in Photos, and leaves our cut alone otherwise', async () => {
    const boardPhone = await phone();
    const { archive } = boardPhone;
    const id = await attempt(boardPhone);
    await archive.update(id, { startMs: 1000, endMs: 5000, coverMs: 2000 });
    // The phone starts to say when a video was edited, which is no edit.
    here(linked('one', { editedAtMs: 5 }));
    await archive.links.look();
    expect(await archive.list(project)).toMatchObject([{ startMs: 1000, endMs: 5000, coverMs: 2000 }]);
    here(linked('one', { editedAtMs: 6, edited: true, durationMs: 4000 }));
    await archive.links.look();
    expect(await archive.list(project)).toMatchObject([
      { startMs: 0, endMs: 4000, coverMs: 0, durationMs: 4000, bytes: 1 },
    ]);
  });

  it('follows an edit of one that is still in review', async () => {
    const { archive } = await phone();
    await archive.links.add([linked('one')]);
    here(linked('one', { edited: true, durationMs: 4000, width: 1280, height: 720 }));
    await archive.links.look();
    expect(await archive.reviewClips()).toMatchObject([{ durationMs: 4000, width: 1280, height: 720 }]);
  });

  it('asks once more for shared ids that were not there yet', async () => {
    const { archive, catalog } = await phone();
    here(linked('one'));
    await archive.links.add([linked('one')]);
    await settled();
    library.sharedIds.mockResolvedValue(['shared']);
    await archive.links.wake();
    await settled();
    await archive.links.wake();
    await settled();
    expect(library.sharedIds).toHaveBeenCalledTimes(2);
    expect(await catalog.db.getAllAsync('SELECT sharedId FROM sources', [])).toEqual([{ sharedId: 'shared' }]);
  });
});

describe('small pictures', () => {
  beforeEach(() => {
    let made = 0;
    library.still.mockImplementation(async (_link, { atMs }) => {
      const uri = `cache/still-${(made += 1)}-${atMs}`;
      files.set(uri, 1);
      return { uri };
    });
  });

  it('makes one for each link right away and keeps it when the video is gone', async () => {
    const boardPhone = await phone();
    const id = await attempt(boardPhone);
    const { archive } = boardPhone;
    expect(library.still).toHaveBeenCalledOnce();
    library.videos.clear();
    await archive.links.look();
    const uri = await archive.links.stills.get(id, 0);
    expect(uri).toContain(stills + id);
    expect(files.has(uri ?? '')).toBe(true);
    expect(library.still).toHaveBeenCalledOnce();
  });

  it('makes a new one for another cover and after an edit, and drops the old one at the next start', async () => {
    const boardPhone = await phone();
    const id = await attempt(boardPhone);
    const { archive } = boardPhone;
    await archive.links.stills.get(id, 3000);
    expect(library.still).toHaveBeenLastCalledWith('ph://one', { atMs: 3000, edge: 480 });
    here(linked('one', { edited: true }));
    await archive.links.look();
    await archive.links.stills.get(id, 0);
    expect(library.still).toHaveBeenCalledTimes(3);
    await archive.links.wake();
    expect([...files.keys()]).toHaveLength(1);
  });

  it('shows the picture it has when a frame can not be read', async () => {
    const boardPhone = await phone();
    const id = await attempt(boardPhone);
    const before = await boardPhone.archive.links.stills.get(id, 0);
    library.still.mockRejectedValue(new Error('only in iCloud'));
    expect(await boardPhone.archive.links.stills.get(id, 3000)).toBe(before);
  });
});

describe('removing', () => {
  it('takes the attempt, its picture and the link, and never the video', async () => {
    const boardPhone = await phone();
    const { archive, catalog } = boardPhone;
    library.still.mockImplementation(async () => {
      files.set('cache/still', 1);
      return { uri: 'cache/still' };
    });
    library.heldLinks.add('ph://one');
    const id = await attempt(boardPhone);
    expect(files.size).toBe(1);
    // Also one that is out of reach.
    library.videos.clear();
    await archive.links.look();
    const shown = await archive.list(project);
    await removeConfirmed(archive, await planRemoval(archive, shown, false));
    await settled();
    expect(await archive.list(project)).toEqual([]);
    expect(files.size).toBe(0);
    expect([...library.heldLinks]).toEqual([]);
    expect(await catalog.db.getAllAsync('SELECT id FROM sources', [])).toEqual([]);
    expect(await catalog.setting('exclude:' + id)).toBeUndefined();
  });

  it('keeps the send of a climb and removes the goes', async () => {
    const boardPhone = await phone();
    const { archive } = boardPhone;
    const send = await attempt(boardPhone, 'send', 'send');
    await attempt(boardPhone, 'try');
    const shown = await archive.list(project);
    const kept = shown.filter(({ id }) => id === send);
    await removeConfirmed(archive, await planRemoval(archive, kept, true, shown));
    expect(await archive.list(project)).toMatchObject([{ id: send }]);
    // A send that may be gone is no reason to remove the others.
    await attempt(boardPhone, 'another');
    library.videos.delete('ph://send');
    await archive.links.look();
    const now = await archive.list(project);
    expect(
      await planRemoval(
        archive,
        now.filter(({ id }) => id === send),
        true,
        now,
      ),
    ).toEqual([]);
  });

  it('discards one from the review', async () => {
    const { archive, catalog } = await phone();
    const [saved] = await archive.links.add([linked('one')]);
    await archive.discardReview(saved?.id ?? '');
    expect(await archive.reviewClips()).toEqual([]);
    expect(await catalog.db.getAllAsync('SELECT id FROM sources', [])).toEqual([]);
  });

  it('leaves no trace when the save fails', async () => {
    const { archive, catalog } = await phone();
    const run = catalog.db.runAsync;
    vi.spyOn(catalog.db, 'runAsync').mockImplementation((sql, binds) =>
      sql.includes('INTO sources') ? Promise.reject(new Error('disk')) : run(sql, binds),
    );
    await expect(archive.links.add([linked('one')])).rejects.toThrow('rolled back');
    expect(await archive.reviewClips()).toEqual([]);
  });
});

describe('with everything else', () => {
  it('counts no space for a link, and gives rows of logs the state of the link', async () => {
    const boardPhone = await phone();
    const { archive, catalog } = boardPhone;
    const id = await attempt(boardPhone);
    expect(await archive.usage()).toMatchObject([{ count: 1, localBytes: 0 }]);
    expect(await archive.reviewSummary()).toEqual({ count: 0, bytes: 0 });
    library.videos.clear();
    await archive.links.look();
    await archive.attach([id], 'tick', null);
    expect((await filedClips(catalog.db)).byLog.get('tick')).toMatchObject([{ id, link: 'gone', local: false }]);
  });

  it('repairs what an app from before links did to the rows, and clears up after it', async () => {
    const boardPhone = await phone();
    const { catalog, reopen } = boardPhone;
    library.heldLinks.add('ph://gone-with-the-old-app');
    await attempt(boardPhone, 'a');
    const removed = await attempt(boardPhone, 'b');
    await boardPhone.archive.links.add([linked('c')]);
    await settled();
    files.set(stills + 'left.jpg', 1);
    // It looked for a file, and it removes only the row it knows.
    await catalog.db.runAsync("UPDATE clips SET state='missing'", []);
    await catalog.db.runAsync("UPDATE review SET state='missing'", []);
    await catalog.db.runAsync('DELETE FROM clips WHERE id=?', [removed]);
    here(linked('c'));
    const archive = reopen();
    await archive.recover();
    await archive.links.wake();
    expect(await archive.list(project)).toMatchObject([{ link: 'here', local: true }]);
    expect((await archive.reviewClips())[0].missing).toBeUndefined();
    expect(await catalog.db.getAllAsync('SELECT link FROM sources', [])).toEqual([
      { link: 'ph://a' },
      { link: 'ph://c' },
    ]);
    expect([...library.heldLinks]).toEqual([]);
    expect(files.size).toBe(0);
  });

  it('still shows the attempts in an app without the library', async () => {
    const boardPhone = await phone();
    await attempt(boardPhone);
    phoneLibrary.now = null;
    const archive = boardPhone.reopen();
    await archive.links.wake();
    expect(await archive.list(project)).toMatchObject([{ link: 'here' }]);
    await expect(archive.links.take('job')).rejects.toThrow();
  });

  it('stops with the account', async () => {
    const { archive, retire } = await phone();
    const adding = archive.links.add([linked('one')]);
    retire();
    await expect(adding).rejects.toThrow();
    await archive.links.wake();
    expect(library.look).not.toHaveBeenCalled();
  });
});
