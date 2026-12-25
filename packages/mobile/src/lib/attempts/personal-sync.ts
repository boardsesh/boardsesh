import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import type { AttemptStorage } from '../../../modules/attempt-storage/src';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import type { ClipRow } from './catalog';
import { beginRemoteRemoval, confirmFolder, statusFor, type Status } from './personal-folder';
import { readClip } from './types';
import {
  latestManifests,
  manifestName,
  movieName,
  parseManifest,
  pendingUploads,
  restoreManifest,
  type Manifest,
} from './manifests';

const pause = () => {
  throw Object.assign(new Error('Transfer paused'), { code: 'ERR_PENDING' });
};
let choosing = Promise.resolve();

/** One foreground transfer at a time. No provider call holds the SQLite queue. */
export class PersonalSync {
  enabled = false;
  status: Status = 'off';
  private generation = 0;
  private active = true;
  private pending = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tasks = Promise.resolve();
  private readonly key: string;
  constructor(
    private readonly archive: Archive,
    private readonly provider: AttemptStorage,
  ) {
    this.key = archive.key;
  }

  private check(generation = this.generation) {
    if (!this.archive.current() || this.archive.sync !== this || generation !== this.generation) {
      throw new Error('Archive retired');
    }
  }
  private ready(generation: number) {
    this.check(generation);
    if (!this.active || !this.enabled) {
      pause();
    }
  }

  private change(status: Status) {
    this.status = status;
    if (this.archive.current()) {
      notifyArchive();
    }
  }

  async start() {
    const generation = this.generation;
    const enabled = await this.archive.run(() => this.archive.catalog.setting('sync'));
    this.check(generation);
    this.enabled = enabled === 'yes';
    if (this.enabled) {
      this.schedule();
    }
  }
  stop() {
    this.generation++;
    this.active = false;
    clearTimeout(this.timer);
  }
  foreground(active: boolean) {
    this.active = active;
    if (active) {
      this.schedule();
    }
  }

  private saveConsent(enabled: boolean) {
    return this.archive.run(async () => {
      await this.archive.catalog.db.runAsync("INSERT OR REPLACE INTO preferences VALUES('sync',?)", [
        enabled ? 'yes' : 'no',
      ]);
      this.enabled = enabled;
    });
  }

  async connect() {
    const generation = ++this.generation;
    // Picker completion can arrive after sign-out. Serialize consent even across account changes.
    const select = choosing.then(async () => {
      this.check(generation);
      this.change('active');
      await this.saveConsent(false);
      this.check(generation);
      if (!(await this.provider.connect(this.key))) {
        this.change('off');
        return;
      }
      try {
        this.check(generation);
        const names = await this.provider.list(this.key);
        this.check(generation);
        await confirmFolder(this.archive, new Set(names));
        this.check(generation);
        await this.saveConsent(true);
        this.check(generation);
      } catch (error) {
        await this.provider.disconnect(this.key);
        throw error;
      }
    });
    choosing = select.catch(() => {});
    try {
      await select;
      this.check(generation);
      if (this.enabled) {
        await this.retry();
      }
    } catch (error) {
      if (generation === this.generation) {
        this.change(statusFor(error));
      }
    }
  }

  async disconnect() {
    const generation = ++this.generation;
    this.enabled = false;
    clearTimeout(this.timer);
    await this.saveConsent(false);
    this.check(generation);
    try {
      await this.provider.disconnect(this.key);
      this.change('off');
    } catch (error) {
      this.change(statusFor(error));
    }
  }

  schedule() {
    if (!this.enabled || !this.active) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.retry();
    }, 1000);
  }

  private serial<Result>(operation: (generation: number) => Promise<Result>) {
    const generation = this.generation;
    const result = this.tasks.then(async () => {
      this.ready(generation);
      return operation(generation);
    });
    this.tasks = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  async retry() {
    if (!this.enabled || !this.active) {
      return;
    }
    if (this.running) {
      this.pending = true;
      return;
    }
    this.running = true;
    const generation = this.generation;
    this.change('active');
    try {
      await this.serial((ticket) => this.reconcile(ticket));
      this.ready(generation);
      this.change('current');
    } catch (error) {
      if (generation === this.generation) {
        this.change(statusFor(error));
        if (this.status === 'pending' && this.active) {
          clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            void this.retry();
          }, 30000);
        }
      }
    } finally {
      this.running = false;
      if (this.pending) {
        this.pending = false;
        this.schedule();
      }
    }
  }

  private async scratch<Result>(task: (file: File) => Promise<Result>) {
    const file = new File(this.archive.root, '.transfer-' + randomUUID());
    const original = file.uri;
    try {
      return await task(file);
    } finally {
      // File.move mutates file.uri. Never follow it to the final movie.
      const leftover = new File(original);
      if (leftover.exists) {
        leftover.delete();
      }
    }
  }

  private async readManifest(id: string, revision: number, generation: number) {
    return this.scratch(async (file) => {
      this.ready(generation);
      await this.provider.get(this.key, manifestName(id, revision), file.uri);
      this.ready(generation);
      if (!file.exists || file.size > 65536) {
        throw new Error('Invalid manifest');
      }
      return parseManifest(await file.text(), this.key, id, revision);
    });
  }

  private async reconcile(generation: number) {
    const { archive } = this;
    const listing = await this.provider.list(this.key);
    this.ready(generation);
    const names = new Set(listing);
    await confirmFolder(archive, names, (name) =>
      this.scratch(async (file) => {
        await file.write('{}');
        this.ready(generation);
        await this.provider.put(this.key, name, file.uri);
        this.ready(generation);
      }),
    );
    this.ready(generation);
    const remote = latestManifests(listing);
    const known = await archive.run(() =>
      archive.catalog.db.getAllAsync<{ id: string; synced: number | null; excluded: number; reserved: number }>(
        "SELECT id,synced,digest IS NOT NULL AS reserved,EXISTS(SELECT 1 FROM preferences WHERE key='exclude:'||clips.id) AS excluded FROM clips",
        [],
      ),
    );
    const local = new Map(known.map((row) => [row.id, row]));
    // Excluded rows with a digest are removals awaiting explicit retry. Do not
    // re-upload, auto-delete or report that the provider is up to date.
    let trouble: unknown = known.some((row) => row.excluded && row.reserved) ? { code: 'ERR_UNAVAILABLE' } : null;
    for (const [id, revision] of remote) {
      this.ready(generation);
      const entry = local.get(id);
      if (entry?.excluded || entry?.synced === null || entry?.synced === revision) {
        continue;
      }
      if (!names.has(movieName(id))) {
        trouble = { code: 'ERR_PENDING' };
        continue;
      }
      try {
        const manifest = await this.readManifest(id, revision, generation);
        this.ready(generation);
        await archive.run(() => restoreManifest(archive.catalog, manifest));
      } catch (error) {
        trouble = error;
      }
    }
    for (const entry of known) {
      if (entry.synced !== null && !entry.excluded && (!remote.has(entry.id) || !names.has(movieName(entry.id)))) {
        // A folder switch, delayed listing or external deletion must never cause silent re-upload.
        trouble = { code: 'ERR_UNAVAILABLE' };
      }
    }
    for (const row of await archive.run(() => pendingUploads(archive.catalog))) {
      this.ready(generation);
      const clip = readClip(JSON.parse(row.payload));
      if (row.synced !== null && (remote.get(clip.id) !== row.synced || !names.has(movieName(clip.id)))) {
        continue;
      }
      if (row.state === 'ready') {
        try {
          const file = archive.movie(clip.id);
          if (!file.exists || file.size !== clip.bytes) {
            trouble = { code: 'ERR_UNAVAILABLE' };
            await archive.markDamaged(clip.id);
            continue;
          }
        } catch {
          // The OS can lock a protected file while the queue is draining.
          trouble = { code: 'ERR_UNAVAILABLE' };
          continue;
        }
      }
      await this.upload(clip.id, row, generation);
    }
    if (trouble) {
      throw trouble;
    }
  }

  private async upload(id: string, row: ClipRow, generation: number) {
    const { archive, provider, key } = this;
    const clip = readClip(JSON.parse(row.payload));
    let digest = row.digest;
    const movie = archive.movie(id);
    if (row.synced === null) {
      if (!movie.exists || movie.size !== clip.bytes) {
        throw new Error('File unavailable');
      }
      digest = await provider.checksum(key, movie.uri);
      this.ready(generation);
      // Reserve the recording before a provider may hold it. A concurrent cleanup checks this marker.
      const reserved = digest;
      await archive.run(async () => {
        const latest = await archive.catalog.find(id);
        if (latest?.state !== 'ready' || latest.revision !== row.revision) {
          pause();
        }
        await archive.catalog.db.runAsync('UPDATE clips SET digest=? WHERE id=?', [reserved, id]);
      });
      this.ready(generation);
      await provider.put(key, movieName(id), movie.uri);
    }
    if (!digest) {
      throw new Error('Unknown file');
    }
    const manifest: Manifest = { version: 1, owner: key, clip, revision: row.revision, digest };
    this.ready(generation);
    const latest = await archive.run(() => archive.catalog.find(id));
    if (latest?.revision !== row.revision) {
      pause();
    }
    await this.scratch(async (file) => {
      await file.write(JSON.stringify(manifest));
      this.ready(generation);
      await provider.put(key, manifestName(id, row.revision), file.uri);
    });
    this.ready(generation);
    await archive.run(() =>
      archive.catalog.db.runAsync('UPDATE clips SET digest=?,synced=? WHERE id=?', [manifest.digest, row.revision, id]),
    );
  }

  private async checkedCopy(id: string, row: ClipRow, generation: number, consume: (file: File) => Promise<void>) {
    const clip = readClip(JSON.parse(row.payload));
    if (Paths.availableDiskSpace < clip.bytes + 1024 * 1024) {
      throw Object.assign(new Error('Storage full'), { code: 'ERR_NO_SPACE' });
    }
    await this.scratch(async (file) => {
      this.ready(generation);
      await this.provider.get(this.key, movieName(id), file.uri);
      if (
        !file.exists ||
        file.size !== clip.bytes ||
        !row.digest ||
        (await this.provider.checksum(this.key, file.uri)) !== row.digest
      ) {
        throw new Error('Invalid copy');
      }
      this.ready(generation);
      await consume(file);
    });
  }

  download(id: string) {
    return this.serial(async (generation) => {
      const { archive } = this;
      const row = await archive.run(() => archive.catalog.find(id));
      if (!row?.synced || !row.digest) {
        throw new Error('No cloud copy');
      }
      const uri = archive.uri(id);
      if (uri) {
        return uri;
      }
      const { digest } = row;
      const destination = archive.movie(id);
      if (
        destination.exists &&
        destination.size === readClip(JSON.parse(row.payload)).bytes &&
        (await this.provider.checksum(this.key, destination.uri)) === digest
      ) {
        this.ready(generation);
        await archive.run(() => archive.markDownloaded(id));
      } else {
        await this.checkedCopy(id, row, generation, (file) =>
          archive.run(async () => {
            this.ready(generation);
            await archive.installDownload(id, file, digest);
          }),
        );
      }
      this.ready(generation);
      notifyArchive();
      return archive.movie(id).uri;
    });
  }

  evict(id: string) {
    return this.serial(async (generation) => {
      const { archive } = this;
      const row = await archive.run(() => archive.catalog.find(id));
      if (!row || row.state !== 'ready' || row.synced !== row.revision) {
        throw new Error('Not synced');
      }
      if ((await this.provider.checksum(this.key, archive.movie(id).uri)) !== row.digest) {
        throw new Error('Local file changed');
      }
      const remote = await this.readManifest(id, row.revision, generation);
      if (remote.digest !== row.digest || JSON.stringify(remote.clip) !== row.payload) {
        throw new Error('Different copy');
      }
      // Re-read the actual movie before discarding the permanent local copy, even after reconnect.
      await this.checkedCopy(id, row, generation, () =>
        archive.run(async () => {
          const latest = await archive.catalog.find(id);
          this.ready(generation);
          if (latest?.revision !== row.revision || latest.synced !== row.revision) {
            throw new Error('Selection changed');
          }
          archive.finishRepair(id);
          await archive.catalog.setState(id, 'evicting');
          const movie = archive.movie(id);
          try {
            this.ready(generation);
            movie.delete();
          } finally {
            await archive.catalog.setState(id, movie.exists ? 'ready' : 'remote');
            notifyArchive();
          }
        }),
      );
    });
  }

  removeRemote(id: string) {
    return this.serial(async (generation) => {
      const { archive, provider, key } = this;
      const row = await archive.run(() => archive.catalog.find(id));
      if (
        row?.state !== 'ready' ||
        !row.digest ||
        (await provider.checksum(key, archive.movie(id).uri)) !== row.digest
      ) {
        throw new Error('Keep a local copy first');
      }
      const names = await provider.list(key);
      this.ready(generation);
      await confirmFolder(archive, new Set(names));
      this.ready(generation);
      // A second phone may already have removed these documents. A matching
      // folder and verified local original make an explicit retry idempotent.
      if (row.synced !== null && names.includes(manifestName(id, row.synced))) {
        const saved = await this.readManifest(id, row.synced, generation);
        if (saved.digest !== row.digest) {
          throw new Error('Different copy');
        }
      }
      this.ready(generation);
      await beginRemoteRemoval(archive, id, row.digest);
      this.ready(generation);
      this.change('active');
      try {
        // Include unlisted partials left by a cancelled first upload. Both providers
        // accept removal of a missing document and retain the original on failure.
        const manifests = new Set(names.filter((name) => name.startsWith(id + '.') && name.endsWith('.json')));
        manifests.add(manifestName(id, row.revision));
        for (const name of manifests) {
          this.ready(generation);
          await provider.remove(key, name);
        }
        this.ready(generation);
        await provider.remove(key, movieName(id));
        this.ready(generation);
        await archive.run(() =>
          archive.catalog.db.runAsync('UPDATE clips SET synced=NULL,digest=NULL WHERE id=?', [id]),
        );
        this.change('pending');
        this.schedule();
      } catch (error) {
        if (generation === this.generation) {
          this.change(statusFor(error));
        }
        throw error;
      }
    });
  }
}
