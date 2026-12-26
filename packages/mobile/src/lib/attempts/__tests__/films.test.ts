import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenVideo } from '../../../../modules/video-intake/src/library-contract';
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
import type { PersonalSync } from '../personal-sync';

const takenMs = 1_700_000_000_000;
let library: ReturnType<typeof fakeLibrary>;
const release = vi.fn();
beforeEach(() => {
  files.clear();
  release.mockReset();
  library = fakeLibrary();
  library.open.mockImplementation((link: string) => ({
    opened: Promise.resolve<OpenVideo>({ uri: 'photos/' + link, durationMs: 12_000, isCopy: false }),
    onProgress: () => {},
    release,
  }));
  phoneLibrary.now = library;
});

async function phone() {
  const { catalog, db } = await testCatalog();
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
  const film = async (name: string, isFilm = true) => {
    files.set('cache/' + name, 'a video');
    const source = { uri: 'cache/' + name, durationMs: 12_000, width: 720, height: 1280, recordedAt: takenMs };
    return (await archive.importVideo(project, source, { isFilm })).id;
  };
  const marks = () =>
    db
      .prepare("SELECT key,setting FROM preferences WHERE key LIKE 'film:%' OR key LIKE 'exclude:%' ORDER BY key")
      .all()
      .map(({ key, setting }) => `${String(key).split(':')[0]} ${String(setting)}`);
  const row = async (id: string) => (await archive.list(project)).find((one) => one.id === id);
  return {
    archive,
    catalog,
    db,
    film,
    marks,
    row,
    open,
    retire: () => (isCurrent = false),
    returns: () => (isCurrent = true),
  };
}

describe('what was filmed goes to the photos of the climber', () => {
  it('becomes a link, and the file goes once the video plays from there', async () => {
    const { archive, film, marks, row, catalog } = await phone();
    const id = await film('take');
    expect(marks()).toEqual(['film waiting']);
    expect(await pendingUploads(catalog)).toEqual([]);
    expect(await archive.films.countWaiting()).toBe(1);
    library.open.mockImplementationOnce(() => {
      // Until it is known to play from there the file stays.
      expect([...files.keys()]).toEqual([`private/${id}.mp4`]);
      return {
        opened: Promise.resolve({ uri: 'x', durationMs: 12_300, isCopy: false }),
        onProgress: () => {},
        release,
      };
    });
    const heard = vi.fn();
    const stop = subscribeArchive(heard);
    await archive.films.send();
    stop();
    expect(library.save).toHaveBeenCalledExactlyOnceWith({
      key: id,
      uri: `private/${id}.mp4`,
      takenMs,
      holder: archive.key,
    });
    expect(library.open).toHaveBeenCalledWith('ph://film-' + id, { network: false });
    expect(release).toHaveBeenCalledOnce();
    expect(library.saved).toHaveBeenCalledExactlyOnceWith(id);
    expect(await row(id)).toMatchObject({ link: 'here', bytes: 1, recordedAt: takenMs, durationMs: 12_000 });
    expect(archive.uri(id)).toBeNull();
    expect([...files.keys()].filter((uri) => uri.endsWith('.mp4'))).toEqual([]);
    expect(marks()).toEqual(['exclude yes']);
    expect(heard).toHaveBeenCalled();

    await archive.films.send();
    expect(library.save).toHaveBeenCalledOnce();
  });

  it('leaves videos alone that were not filmed for it', async () => {
    const { archive, film, marks } = await phone();
    const id = await film('older', false);
    expect(marks()).toEqual([]);
    await archive.films.send();
    expect(library.access).not.toHaveBeenCalled();
    expect(archive.uri(id)).not.toBeNull();
  });

  it('never asks: without an answer from the climber they wait', async () => {
    const { archive, film, marks } = await phone();
    await film('take');
    library.allows = 'unasked';
    await archive.films.send();
    expect(library.save).not.toHaveBeenCalled();
    expect(marks()).toEqual(['film waiting']);
  });

  it('takes over how the phone measures it, so it is found again on a new phone', async () => {
    const { archive, film, row } = await phone();
    const id = await film('take');
    const saved = library.save.getMockImplementation();
    library.save.mockImplementationOnce(async (video) => {
      const stored = await saved!(video);
      return { ...stored, version: { ...stored.version, durationMs: 12_040.4 } };
    });
    await archive.films.send();
    expect(await row(id)).toMatchObject({ link: 'here', durationMs: 12_040 });
  });

  it('keeps them here without access, tells that once, and sends them when access is back', async () => {
    const { archive, film, marks, catalog, row } = await phone();
    const schedule = vi.fn();
    archive.sync = { schedule, stop: () => {} } as unknown as PersonalSync;
    const ids = [await film('one'), await film('two')];
    library.allows = 'denied';
    await archive.films.send();
    expect(schedule).toHaveBeenCalled();
    // Now personal storage may have them.
    expect(marks()).toEqual(['film refused', 'film refused']);
    expect(await pendingUploads(catalog)).toHaveLength(2);
    expect(await archive.films.takeRefused()).toBe(2);
    expect(marks()).toEqual(['film told', 'film told']);
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(0);
    expect(await pendingUploads(catalog)).toHaveLength(2);
    await archive.films.send();
    library.allows = 'limited';
    await archive.films.send();
    expect(await Promise.all(ids.map(async (id) => (await row(id))?.link))).toEqual(['here', 'here']);
    expect(await pendingUploads(catalog)).toEqual([]);
  });

  it('keeps the file when the phone did not take the video, or took it badly, and goes on with the next', async () => {
    const { archive, film, row } = await phone();
    const [full, short, fine] = [await film('full'), await film('short'), await film('fine')];
    library.save.mockRejectedValueOnce(new Error('full'));
    library.open.mockImplementationOnce(() => ({
      opened: Promise.resolve({ uri: 'x', durationMs: 11_000, isCopy: false }),
      onProgress: () => {},
      release,
    }));
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(2);
    expect(archive.uri(full)).not.toBeNull();
    expect(archive.uri(short)).not.toBeNull();
    expect((await row(short))?.link).toBeUndefined();
    expect((await row(fine))?.link).toBe('here');
    // The phone still knows which video it made of the one that didn't fit, and the same key gives it again.
    expect(library.saved.mock.calls).toEqual([[fine]]);
    expect(release).toHaveBeenCalledTimes(2);
    // The climber was told. This try is not news.
    library.save.mockRejectedValueOnce(new Error('full'));
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(0);
    expect((await row(short))?.link).toBe('here');
  });

  it('is one video when the app ends right after the phone took it', async () => {
    const { archive, film, open, row } = await phone();
    const id = await film('take');
    library.open.mockImplementationOnce(() => ({ opened: new Promise(() => {}), onProgress: () => {}, release }));
    void archive.films.send();
    await vi.waitFor(() => expect(library.open).toHaveBeenCalled());
    const next = open();
    await next.recover();
    await next.films.send();
    expect(library.save.mock.calls.map(([{ key }]) => key)).toEqual([id, id]);
    expect(library.videos.size).toBe(1);
    expect((await row(id))?.link).toBe('here');
  });

  it('finishes at the next start when the file could not go yet', async () => {
    const { archive, film, open, row } = await phone();
    const id = await film('take');
    const movie = `private/${id}.mp4`;
    const locked = vi.spyOn(files, 'delete').mockImplementation(() => {
      throw new Error('Locked');
    });
    await archive.films.send();
    locked.mockRestore();
    expect(files.has(movie)).toBe(true);
    await open().recover();
    expect(files.has(movie)).toBe(false);
    expect(await row(id)).toMatchObject({ link: 'here', bytes: 1 });
  });
});

describe('a video that somebody needs now', () => {
  it('waits while the camera or a post holds them, also when that begins halfway', async () => {
    const { archive, film, marks } = await phone();
    const id = await film('take');
    const [camera, post] = [archive.films.hold(), archive.films.hold()];
    camera();
    camera();
    await archive.films.send();
    expect(library.access).not.toHaveBeenCalled();
    post();
    const saved = library.save.getMockImplementation();
    let letGo = () => {};
    library.save.mockImplementationOnce(async (video) => {
      letGo = archive.films.hold();
      return saved!(video);
    });
    await archive.films.send();
    expect(archive.uri(id)).not.toBeNull();
    expect(marks()).toEqual(['film waiting']);
    expect(library.saved).not.toHaveBeenCalled();
    letGo();
    await archive.films.send();
    expect(archive.uri(id)).toBeNull();
    expect(library.videos.size).toBe(1);
  });

  it('stays for as long as the app runs once another app has the file', async () => {
    const { archive, film, open } = await phone();
    const [lent, other] = [await film('lent'), await film('other')];
    archive.films.lend(lent);
    await archive.films.send();
    expect(archive.uri(lent)).not.toBeNull();
    expect(archive.uri(other)).toBeNull();
    const next = open();
    await next.recover();
    await next.films.send();
    expect(next.uri(lent)).toBeNull();
  });

  it('holds them until the next screen can', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const { archive, film } = await phone();
      const id = await film('take');
      archive.films.holdBriefly();
      await archive.films.send();
      expect(archive.uri(id)).not.toBeNull();
      vi.runAllTimers();
      await archive.films.send();
      expect(archive.uri(id)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits while it plays', async () => {
    const { archive, film } = await phone();
    const id = await film('take');
    const playing = archive.openVideo(id, { network: false });
    await playing.opened;
    await archive.films.send();
    expect(library.save).not.toHaveBeenCalled();
    playing.release();
    await archive.films.send();
    expect(archive.uri(id)).toBeNull();
  });
});

describe('a video that has nothing to go for any more', () => {
  it('is forgotten once they removed it', async () => {
    const { archive, film, marks, db } = await phone();
    const id = await film('take');
    db.prepare('DELETE FROM clips WHERE id=?').run(id);
    expect(await archive.films.countWaiting()).toBe(0);
    await archive.films.send();
    expect(library.save).not.toHaveBeenCalled();
    expect(library.saved).toHaveBeenCalledExactlyOnceWith(id);
    expect(marks()).toEqual([]);
  });

  it('is forgotten once personal storage has it, also when that began during the save', async () => {
    const { archive, film, marks, db } = await phone();
    const [stored, late] = [await film('stored'), await film('late')];
    const store = db.prepare("UPDATE clips SET digest='abc' WHERE id=?");
    store.run(stored);
    const saved = library.save.getMockImplementation();
    library.save.mockImplementationOnce(async (video) => {
      store.run(late);
      return saved!(video);
    });
    await archive.films.send();
    expect(library.save).toHaveBeenCalledOnce();
    expect(archive.uri(stored)).not.toBeNull();
    expect(archive.uri(late)).not.toBeNull();
    expect(marks().filter((mark) => mark.startsWith('film'))).toEqual([]);
  });

  it('stays a file when the same video is linked already as another attempt', async () => {
    const { archive, film, row } = await phone();
    const id = await film('take');
    // Not recognised when they picked it, so there are two.
    await archive.links.add([linked('film-' + id, { durationMs: 20_000 })]);
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(1);
    expect((await row(id))?.link).toBeUndefined();
    expect(archive.uri(id)).not.toBeNull();
  });

  it('waits for its climber when they sign out during the save, and is one video then', async () => {
    const { archive, film, marks, retire, returns, open, row } = await phone();
    const id = await film('take');
    const saved = library.save.getMockImplementation();
    library.save.mockImplementationOnce(async (video) => {
      retire();
      return saved!(video);
    });
    await expect(archive.films.send()).rejects.toThrow();
    expect(marks()).toEqual(['film waiting']);
    expect(library.saved).not.toHaveBeenCalled();
    returns();
    const next = open();
    await next.recover();
    await next.films.send();
    expect(library.videos.size).toBe(1);
    expect((await row(id))?.link).toBe('here');
  });
});

describe('what the climber still has to hear', () => {
  it('is kept until there is a screen for it, whoever tried', async () => {
    const { archive, film, open, marks } = await phone();
    await film('take');
    library.save.mockRejectedValue(new Error('full'));
    await archive.films.send();
    await archive.films.send();
    expect(marks()).toEqual(['film refused']);
    const next = open();
    await next.recover();
    expect(await next.films.takeRefused()).toBe(1);
    expect(await next.films.takeRefused()).toBe(0);
  });

  it('is said once when the climber wanted them here, and they still go on a later try', async () => {
    const { archive, film, marks, catalog } = await phone();
    const id = await film('take');
    await archive.films.keepHere();
    expect(marks()).toEqual(['film refused']);
    expect(await archive.films.takeRefused()).toBe(1);
    expect(await archive.films.takeRefused()).toBe(0);
    expect(await pendingUploads(catalog)).toHaveLength(1);
    await archive.films.send();
    expect(archive.uri(id)).toBeNull();
  });

  it('keeps personal storage away for as long as another try is going on', async () => {
    const { archive, film, catalog, marks } = await phone();
    const id = await film('take');
    await archive.films.keepHere();
    await archive.films.takeRefused();
    library.save.mockImplementationOnce(async () => {
      expect(marks()).toEqual(['film again']);
      expect(await pendingUploads(catalog, id)).toEqual([]);
      throw new Error('full');
    });
    await archive.films.send();
    expect(marks()).toEqual(['film told']);
    expect(await pendingUploads(catalog, id)).toHaveLength(1);
    expect(await pendingUploads(catalog, 'another')).toEqual([]);
  });

  it('is not said about one that another try began with meanwhile', async () => {
    const { archive, film, marks, catalog, db } = await phone();
    await film('take');
    library.save.mockRejectedValueOnce(new Error('full'));
    await archive.films.send();
    const find = catalog.byIds.bind(catalog);
    vi.spyOn(catalog, 'byIds').mockImplementationOnce(async (ids) => {
      const clips = await find(ids);
      db.prepare("UPDATE preferences SET setting='waiting' WHERE key LIKE 'film:%'").run();
      return clips;
    });
    expect(await archive.films.takeRefused()).toBe(0);
    expect(marks()).toEqual(['film waiting']);
    expect(await pendingUploads(catalog)).toEqual([]);
  });

  it('is not said twice when something holds them during another try', async () => {
    const { archive, film, catalog } = await phone();
    const id = await film('take');
    library.save.mockRejectedValueOnce(new Error('full'));
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(1);
    const saved = library.save.getMockImplementation();
    let letGo = () => {};
    library.save.mockImplementationOnce(async (video) => {
      letGo = archive.films.hold();
      return saved!(video);
    });
    await archive.films.send();
    expect(await archive.films.takeRefused()).toBe(0);
    // The phone has it now, so storage would be a second one.
    expect(await pendingUploads(catalog, id)).toEqual([]);
    letGo();
    await archive.films.send();
    expect(archive.uri(id)).toBeNull();
    expect(library.videos.size).toBe(1);
  });

  it('lets the one that is being saved through when the others stay here, and stops there', async () => {
    const { archive, film, catalog, marks } = await phone();
    const [first, second] = [await film('first'), await film('second')];
    const saved = library.save.getMockImplementation();
    let keeping = Promise.resolve();
    library.save.mockImplementationOnce(async (video) => {
      keeping = archive.films.keepHere();
      expect(await pendingUploads(catalog)).toEqual([]);
      return saved!(video);
    });
    await archive.films.send();
    await keeping;
    expect(library.save).toHaveBeenCalledOnce();
    expect(archive.uri(first)).toBeNull();
    expect(archive.uri(second)).not.toBeNull();
    expect(marks()).toEqual(expect.arrayContaining(['film refused']));
    expect(await pendingUploads(catalog, second)).toHaveLength(1);
    // And it goes on with the next try.
    await archive.films.send();
    expect(archive.uri(second)).toBeNull();
  });
});
