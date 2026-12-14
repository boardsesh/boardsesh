import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * The durable half of a spray wall (issue #5448): the photograph.
 *
 * Two behaviours here can lose data or leak it, and neither is visible from any
 * other test:
 *
 *  - **The prune.** A reset mints a NEW `photo_key`, and nothing sweeps
 *    `Paths.document` — that is the point of storing there. Without a prune,
 *    every reset of every wall leaves its predecessor's JPEG on the phone
 *    forever. The prune has to key on what the DATABASE holds, not on what a
 *    sync page carried, because a page names one wall and the device may hold
 *    ten.
 *  - **The empty-set guard.** An empty live set is far more likely to mean "the
 *    caller could not read the rows" than "this device has no walls", so it must
 *    delete nothing. Sign-out's deliberate wipe is a different function.
 *
 * The filesystem is a Map. Everything below is about which names survive.
 */

type FakeFile = { contents: string };

const { files, downloadedUrls, transfers } = vi.hoisted(() => ({
  files: new Map<string, FakeFile>(),
  downloadedUrls: [] as string[],
  transfers: { suspended: false, pending: [] as (() => void)[] },
}));

// Both classes address by their full joined uri, so a file's identity is its
// path — the same thing the real module relies on.
vi.mock('expo-file-system', () => {
  class Directory {
    readonly uri: string;
    constructor(base: string | { uri: string }, name?: string) {
      const baseUri = typeof base === 'string' ? base : base.uri;
      this.uri = name ? `${baseUri}/${name}` : baseUri;
    }
    get exists(): boolean {
      return [...files.keys()].some((path) => path.startsWith(`${this.uri}/`));
    }
    create(): void {
      // Directories are implied by their files in this fake.
    }
    delete(): void {
      for (const path of files.keys()) {
        if (path.startsWith(`${this.uri}/`)) {
          files.delete(path);
        }
      }
    }
    list(): { name: string; delete: () => void }[] {
      return [...files.keys()]
        .filter((path) => path.startsWith(`${this.uri}/`))
        .map((path) => ({
          name: path.slice(this.uri.length + 1),
          delete: () => {
            files.delete(path);
          },
        }));
    }
  }

  class File {
    readonly uri: string;
    constructor(base: string | { uri: string }, name?: string) {
      const baseUri = typeof base === 'string' ? base : base.uri;
      this.uri = name ? `${baseUri}/${name}` : baseUri;
    }
    get exists(): boolean {
      return files.has(this.uri);
    }
    delete(): void {
      files.delete(this.uri);
    }
    moveSync(destination: { uri: string }): void {
      const contents = files.get(this.uri);
      if (!contents) {
        throw new Error(`no such file: ${this.uri}`);
      }
      files.delete(this.uri);
      files.set(destination.uri, contents);
    }
    async copy(destination: { uri: string }): Promise<void> {
      const contents = files.get(this.uri);
      if (!contents) {
        throw new Error(`no such file: ${this.uri}`);
      }
      files.set(destination.uri, { ...contents });
    }
    static downloadFileAsync(
      url: string,
      destination: { uri: string },
    ): Promise<{ moveSync: (to: { uri: string }) => void; uri: string }> {
      downloadedUrls.push(url);
      return new Promise((resolve) => {
        const finish = () => {
          files.set(destination.uri, { contents: url });
          resolve(new File(destination.uri));
        };
        if (transfers.suspended) {
          transfers.pending.push(finish);
        } else {
          finish();
        }
      });
    }
  }

  return { Directory, File, Paths: { document: 'file:///documents', cache: 'file:///cache' } };
});

const {
  SPRAY_PHOTO_STORE_DIR_NAME,
  clearStoredSprayPhotos,
  deleteStoredSprayPhoto,
  pruneStoredSprayPhotos,
  sprayPhotoStoreFileName,
  storeSprayPhoto,
  tryGetStoredSprayPhotoPathSync,
} = await import('../spray-photo-store');

const DIR = `file:///documents/${SPRAY_PHOTO_STORE_DIR_NAME}`;

const pathFor = (photoKey: string) => `${DIR}/${sprayPhotoStoreFileName(photoKey)}`;
const names = () =>
  [...files.keys()].filter((path) => path.startsWith(`${DIR}/`)).map((path) => path.slice(DIR.length + 1));

const KEY_V1 = 'spray-walls/wall-a/photo-1.jpg';
const KEY_V2 = 'spray-walls/wall-a/photo-2.jpg';
const KEY_OTHER = 'spray-walls/wall-b/photo-1.jpg';

beforeEach(() => {
  transfers.suspended = false;
  transfers.pending.length = 0;
  // Advance the real epoch before clearing fixtures; never reset epochs to zero.
  clearStoredSprayPhotos();
  files.clear();
  downloadedUrls.length = 0;
});

describe('storeSprayPhoto', () => {
  it('downloads to .part and only moves a completed file into place', async () => {
    const path = await storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=1');

    expect(path).toBe(pathFor(KEY_V1).replace('file://', ''));
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V1)]);
    // Nothing is left under the staging name: a truncated JPEG under the real
    // name would be handed to the decoder forever.
    expect(names().some((name) => name.endsWith('.part'))).toBe(false);
  });

  // A manual `triggerSync` can run alongside a scheduled cycle, and a rewound
  // cursor re-offers the same wall — so two calls for one key do overlap in the
  // field. Unguarded, both pass the `exists` check, both stream into the one
  // `.part`, and the loser's `moveSync` throws into a catch that deletes the
  // destination the winner had just written: a download that worked, erased.
  it('shares one download between concurrent calls for the same key', async () => {
    const [first, second] = await Promise.all([
      storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=1'),
      storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=2'),
    ]);

    expect(downloadedUrls).toHaveLength(1);
    expect(first).toBe(pathFor(KEY_V1).replace('file://', ''));
    expect(second).toBe(first);
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V1)]);
  });

  it('is a no-op when the key is already on disk', async () => {
    await storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=1');
    await storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=2');

    // The signature changes on every read; the bytes do not. A second fetch per
    // sync cycle would be a download per cycle, forever.
    expect(downloadedUrls).toHaveLength(1);
  });

  it('refuses a URL that is not https, without touching the disk', async () => {
    // Defence in depth on a URL this module did not build. `downloadFileAsync`
    // will happily read a `file://` path, so a bug upstream could otherwise copy
    // an arbitrary local file into the store and render it as somebody's wall.
    // Every legitimate payload is a presigned https URL.
    for (const hostileUrl of [
      'file:///etc/passwd',
      'http://private.example/photo',
      '//private.example/photo',
      'data:image/jpeg;base64,AAAA',
    ]) {
      expect(await storeSprayPhoto(KEY_V1, hostileUrl)).toBeNull();
    }

    expect(downloadedUrls).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('resolves a stored photo synchronously, and answers null for one it has not got', async () => {
    expect(tryGetStoredSprayPhotoPathSync(KEY_V1)).toBeNull();
    await storeSprayPhoto(KEY_V1, 'https://private.example/photo?sig=1');
    expect(tryGetStoredSprayPhotoPathSync(KEY_V1)).toBe(pathFor(KEY_V1).replace('file://', ''));
    expect(tryGetStoredSprayPhotoPathSync(null)).toBeNull();
  });
});

describe('pruneStoredSprayPhotos', () => {
  it('deletes the generation a reset replaced, keeping the live one', async () => {
    await storeSprayPhoto(KEY_V1, 'https://private.example/a?sig=1');
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    expect(names()).toHaveLength(2);

    const deleted = pruneStoredSprayPhotos([KEY_V2]);

    expect(deleted).toBe(1);
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V2)]);
  });

  it('keeps every wall the device still holds, not just the one that was pulled', async () => {
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    await storeSprayPhoto(KEY_OTHER, 'https://private.example/b?sig=1');

    pruneStoredSprayPhotos([KEY_V2, KEY_OTHER]);

    expect(names().sort()).toEqual([sprayPhotoStoreFileName(KEY_OTHER), sprayPhotoStoreFileName(KEY_V2)].sort());
  });

  it('reaps an orphaned .part but never one belonging to a live key', async () => {
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    // A download killed mid-flight, for a key no wall claims any more.
    files.set(`${DIR}/${sprayPhotoStoreFileName(KEY_V1)}.part`, { contents: 'half' });
    // And one for the wall that IS live — it may be in flight right now.
    files.set(`${DIR}/${sprayPhotoStoreFileName(KEY_V2)}.part`, { contents: 'half' });

    pruneStoredSprayPhotos([KEY_V2]);

    expect(names().sort()).toEqual([sprayPhotoStoreFileName(KEY_V2), `${sprayPhotoStoreFileName(KEY_V2)}.part`].sort());
  });

  it('deletes NOTHING for an empty live set', async () => {
    // An empty set means the caller could not read the rows far more often than
    // it means the device holds no walls, and guessing wrong wipes every photo.
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');

    expect(pruneStoredSprayPhotos([])).toBe(0);
    expect(names()).toHaveLength(1);
  });

  it('keeps generation staging for a live key and deletes orphan or malformed staging', () => {
    const liveName = sprayPhotoStoreFileName(KEY_V2);
    const livePartial = `${liveName}-launch123-1-2-3-4.part`;
    for (const name of [
      livePartial,
      `${sprayPhotoStoreFileName(KEY_V1)}-launch123-1-2-3-4.part`,
      `${liveName}-not-a-generation.part`,
    ]) {
      files.set(`${DIR}/${name}`, { contents: 'half' });
    }

    expect(pruneStoredSprayPhotos([KEY_V2])).toBe(2);
    expect(names()).toEqual([livePartial]);
  });

  it('discards a download still in flight for a key no wall names any more', async () => {
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    transfers.suspended = true;
    const superseded = storeSprayPhoto(KEY_V1, 'https://private.example/a?sig=1');

    pruneStoredSprayPhotos([KEY_V2]);
    transfers.pending.shift()!();

    expect(await superseded).toBeNull();
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V2)]);
  });
});

describe('deleteStoredSprayPhoto', () => {
  it('fences a removed wall’s late download while a fresh download for the same key lands', async () => {
    transfers.suspended = true;
    const pending = storeSprayPhoto(KEY_V1, 'https://private.example/a?sig=old');
    deleteStoredSprayPhoto(KEY_V1);
    transfers.suspended = false;
    // Not joined to the revoked transfer: it stages under its own generation.
    expect(await storeSprayPhoto(KEY_V1, 'https://private.example/a?sig=new')).not.toBeNull();
    expect(downloadedUrls).toHaveLength(2);

    transfers.pending.shift()!();
    expect(await pending).toBeNull();
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V1)]);
    expect(files.get(pathFor(KEY_V1))?.contents).toBe('https://private.example/a?sig=new');
  });

  it('removes one wall’s photo and its staging file, leaving the others', async () => {
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    await storeSprayPhoto(KEY_OTHER, 'https://private.example/b?sig=1');
    files.set(`${DIR}/${sprayPhotoStoreFileName(KEY_V2)}.part`, { contents: 'half' });

    deleteStoredSprayPhoto(KEY_V2);

    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_OTHER)]);
  });

  it('is a no-op for a wall that never had a photo', async () => {
    await storeSprayPhoto(KEY_OTHER, 'https://private.example/b?sig=1');

    deleteStoredSprayPhoto(null);
    deleteStoredSprayPhoto(undefined);

    expect(names()).toHaveLength(1);
  });
});

describe('clearStoredSprayPhotos', () => {
  it('rejects a late old-session completion without erasing the new session’s same-key photo', async () => {
    transfers.suspended = true;
    const oldDownload = storeSprayPhoto(KEY_V1, 'https://old.example/photo');
    clearStoredSprayPhotos();
    transfers.suspended = false;
    await storeSprayPhoto(KEY_V1, 'https://new.example/photo');
    transfers.pending.shift()!();
    expect(await oldDownload).toBeNull();
    expect(files.get(pathFor(KEY_V1))?.contents).toBe('https://new.example/photo');
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V1)]);
  });

  it('rejects a late completion for a deleted key while preserving another wall', async () => {
    await storeSprayPhoto(KEY_V2, 'https://other.example/photo');
    transfers.suspended = true;
    const oldDownload = storeSprayPhoto(KEY_V1, 'https://old.example/photo');
    deleteStoredSprayPhoto(KEY_V1);
    transfers.suspended = false;
    transfers.pending.shift()!();
    expect(await oldDownload).toBeNull();
    expect(names()).toEqual([sprayPhotoStoreFileName(KEY_V2)]);
  });
  it('takes every photograph, whoever it belonged to', async () => {
    await storeSprayPhoto(KEY_V2, 'https://private.example/a?sig=2');
    await storeSprayPhoto(KEY_OTHER, 'https://private.example/b?sig=1');

    clearStoredSprayPhotos();

    expect(names()).toEqual([]);
  });
});

// A climber usually opens a wall before downloading it, so the renderer's cache
// already holds the photo. The key is the identity: those bytes ARE this photo.
describe('storeSprayPhoto adopting the renderer copy', () => {
  const KEY = 'spray-walls/wall-a/photo-1.jpg';
  const URL = 'https://private.example/a?sig=1';
  const CACHED = '/cache/spray-walls/4-v9.jpg';

  it('copies the cached file instead of downloading it', async () => {
    files.set(`file://${CACHED}`, { contents: 'cached bytes' });

    const path = await storeSprayPhoto(KEY, URL, 4, CACHED);

    expect(path).toBe(`/documents/${SPRAY_PHOTO_STORE_DIR_NAME}/${sprayPhotoStoreFileName(KEY)}`);
    expect(downloadedUrls).toEqual([]);
    expect(files.get(`${DIR}/${sprayPhotoStoreFileName(KEY)}`)?.contents).toBe('cached bytes');
    // The renderer keeps its own copy: a board on screen may be drawing it.
    expect(files.has(`file://${CACHED}`)).toBe(true);
    // Nothing staged is left behind.
    expect([...files.keys()].some((name) => name.endsWith('.part'))).toBe(false);
  });

  // The sweeper or the OS can take the cache file between lookup and copy.
  it('downloads when the cached file has gone', async () => {
    const path = await storeSprayPhoto(KEY, URL, 4, CACHED);

    expect(path).not.toBeNull();
    expect(downloadedUrls).toEqual([URL]);
    expect(files.get(`${DIR}/${sprayPhotoStoreFileName(KEY)}`)?.contents).toBe(URL);
  });
});
