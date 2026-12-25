import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseAsync } from 'expo-sqlite';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { readLocalUserId } from '../local-user-id';
import { PersonalSync } from './personal-sync';
import { finishRemoval } from './cleanup';
import { Catalog, parseRow } from './catalog';
import { notifyArchive } from './changes';
import {
  readClip,
  validId,
  type Attempt,
  type AttemptEdit,
  type AttemptProject,
  type AttemptQuery,
  type ImportSource,
  type ProjectKey,
} from './types';

export async function openArchive(current: () => boolean) {
  const owner = await readLocalUserId();
  if (!owner || !attemptStorage || !current()) {
    return null;
  }
  const key = await digestStringAsync(CryptoDigestAlgorithm.SHA256, 'boardsesh/attempts/1/' + owner);
  const root = await attemptStorage.directory(key);
  if (!current()) {
    return null;
  }
  const database = await openDatabaseAsync('attempts.db', { useNewConnection: true }, root);
  try {
    const catalog = new Catalog(database);
    await catalog.initialize(key);
    const archive = new Archive(owner, key, root, catalog, current, () => database.closeAsync());
    await archive.recover();
    return archive;
  } catch {
    await database.closeAsync();
    throw new Error('Archive unavailable');
  }
}

/** Keep all work on this connection serial, including final close after retiring an owner. */
export class Archive {
  private tail = Promise.resolve();
  private retired = false;
  sync: PersonalSync | null = null;
  enablePersonalStorage() {
    if (attemptStorage) {
      this.sync = new PersonalSync(this, attemptStorage);
    }
  }
  private changed() {
    notifyArchive();
    this.sync?.schedule();
  }

  constructor(
    readonly owner: string,
    readonly key: string,
    readonly root: string,
    readonly catalog: Catalog,
    private readonly stillOwner: () => boolean,
    private readonly closeConnection: () => Promise<void>,
  ) {}

  current() {
    return !this.retired && this.stillOwner();
  }
  assertCurrent() {
    if (!this.current()) {
      throw new Error('Archive closed');
    }
  }

  close() {
    this.retired = true;
    this.sync?.stop();
    return this.tail.then(this.closeConnection);
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    const answer = this.tail.then(async () => {
      this.assertCurrent();
      const result = await task();
      this.assertCurrent();
      return result;
    });
    this.tail = answer.then(
      () => {},
      () => {},
    );
    return answer;
  }

  movie(id: string) {
    if (!validId(id)) {
      throw new Error('Invalid clip');
    }
    return new File(this.root, id + '.mp4');
  }

  private readonly damaged = new Set<string>();

  uri(id: string) {
    try {
      if (!this.current() || this.damaged.has(id)) {
        return null;
      }
      const file = this.movie(id);
      return file.exists && file.size > 0 ? file.uri : null;
    } catch {
      return null;
    }
  }

  markDamaged(id: string) {
    return this.run(async () => {
      if ((await this.catalog.find(id))?.state === 'ready') {
        this.damaged.add(id);
        await this.catalog.setState(id, 'missing');
      }
    });
  }

  list(query: AttemptQuery) {
    return this.run(async () => {
      const clips = await this.catalog.list(query);
      for (const clip of clips) {
        const file = this.movie(clip.id);
        try {
          const playable = file.exists && file.size === clip.bytes;
          if (playable) {
            this.damaged.delete(clip.id);
          } else {
            this.damaged.add(clip.id);
          }
          if (clip.local !== playable) {
            await this.catalog.setState(clip.id, playable ? 'ready' : 'missing');
            clip.local = playable;
          }
        } catch {
          // The device may have locked. Retry on next access.
          clip.local = false;
        }
      }
      return clips;
    });
  }
  angles(project: ProjectKey) {
    return this.run(() => this.catalog.angles(project));
  }
  usage() {
    return this.run(() => this.catalog.usage());
  }

  importVideo(project: AttemptProject, source: ImportSource): Promise<Attempt> {
    return this.run(async () => {
      const file = new File(source.uri);
      const bytes = file.size;
      const durationMs = Math.round(source.durationMs);
      const clip = readClip({
        ...project,
        id: randomUUID(),
        attemptNumber: await this.catalog.nextNumber(project),
        recordedAt: Math.round(source.recordedAt ?? Date.now()),
        outcome: source.outcome ?? 'try',
        durationMs,
        width: source.width,
        height: source.height,
        bytes,
        startMs: 0,
        endMs: durationMs,
        coverMs: 0,
        postId: null,
      });
      const disposable = file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/'));
      const destination = new File(this.root, clip.id + (disposable ? '.incoming' : '.copy'));
      if (Paths.availableDiskSpace < (disposable ? 0 : bytes) + 1024 * 1024) {
        throw new Error('Storage full');
      }
      await this.catalog.stage(clip);
      this.assertCurrent();
      // Only a camera/picker cache copy can be moved. Never move a file in a personal folder.
      if (disposable) {
        await file.move(destination);
      } else {
        await file.copy(destination);
      }
      if (!destination.exists || destination.size !== bytes) {
        throw new Error('Incomplete clip');
      }
      await destination.move(this.movie(clip.id));
      await this.catalog.setState(clip.id, 'ready');
      this.changed();
      return { ...clip, local: true, cloud: false };
    });
  }

  update(id: string, patch: AttemptEdit) {
    return this.run(async () => {
      await this.edit(id, patch);
      this.changed();
    });
  }

  private async edit(id: string, patch: AttemptEdit) {
    const row = await this.catalog.find(id);
    if (!row || !['ready', 'missing', 'remote'].includes(row.state)) {
      throw new Error('Missing clip');
    }
    const clip = readClip({ ...parseRow(row), ...patch, id });
    await this.catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  }

  attach(ids: string[], tickUuid: string | null, sessionId: string | null) {
    return this.run(async () => {
      await this.catalog.db.execAsync('BEGIN IMMEDIATE');
      try {
        for (const id of ids) {
          await this.edit(id, { tickUuid, sessionId });
        }
        this.assertCurrent();
        await this.catalog.db.execAsync('COMMIT');
      } catch {
        await this.catalog.db.execAsync('ROLLBACK');
        throw new Error('Attachment failed');
      }
      this.changed();
    });
  }

  async markDownloaded(id: string) {
    await this.catalog.setState(id, 'ready');
    this.damaged.delete(id);
  }

  async download(id: string): Promise<string> {
    this.assertCurrent();
    const original = this.uri(id);
    if (original) {
      return original;
    }
    if (!this.sync) {
      throw new Error('Clip unavailable');
    }
    return this.sync.download(id);
  }

  async recover() {
    // No live transfers at first open. Transfers use fresh UUIDs, never the final movie path.
    try {
      for (const entry of new Directory(this.root).list()) {
        if (entry instanceof File && entry.name.startsWith('.transfer-') && validId(entry.name.slice(10))) {
          entry.delete();
        }
      }
    } catch {
      // A locked scratch file can be retried at next launch.
    }
    const missing = await this.catalog.db.getAllAsync<{ id: string }>("SELECT id FROM clips WHERE state='missing'", []);
    for (const { id } of missing) {
      this.damaged.add(id);
    }
    for (const row of await this.catalog.pending()) {
      this.assertCurrent();
      try {
        const clip = parseRow(row);
        const file = this.movie(clip.id);
        if (row.state === 'evicting') {
          await this.catalog.setState(clip.id, file.exists ? 'ready' : 'remote');
        } else if (row.state === 'removing') {
          await finishRemoval(this, clip.id);
        } else if (row.state === 'importing') {
          // An interrupted copy is never made playable. Its source still belongs to the picker.
          const copy = new File(this.root, clip.id + '.copy');
          // Only an incomplete copy can be reclaimed. A camera take may be the only original.
          if (copy.exists && copy.size < clip.bytes) {
            copy.delete();
          }
          const staged = copy.exists ? copy : new File(this.root, clip.id + '.incoming');
          if (!file.exists && staged.exists && staged.size === clip.bytes) {
            await staged.move(file);
          }
          if (file.exists && file.size === clip.bytes) {
            await this.catalog.setState(clip.id, 'ready');
          } else if (!file.exists && !staged.exists) {
            await this.catalog.db.runAsync("DELETE FROM clips WHERE id=? AND state='importing'", [clip.id]);
          } else {
            this.damaged.add(clip.id);
            await this.catalog.setState(clip.id, 'missing');
          }
        }
      } catch {
        // Keep the journal intent. One unavailable file must not lock the entire library.
      }
    }
  }
}
