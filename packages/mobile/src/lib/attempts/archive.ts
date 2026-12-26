import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseAsync } from 'expo-sqlite';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { readLocalUserId } from '../local-user-id';
import { PersonalSync } from './personal-sync';
import { finishRemoval } from './cleanup';
import { Catalog, parseRow } from './catalog';
import { notifyArchive } from './changes';
import { recoverLateTakes } from './late-take';
import {
  discardReview,
  hasRecording,
  editReview,
  fileReview,
  filedSends,
  reviewClips,
  reviewSummary,
  stageReview,
  type ReviewClip,
  type ReviewPatch,
} from './review';
import { sessionVideos } from './session-videos';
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
    void recoverLateTakes(archive);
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
      if (!file.exists) {
        return null;
      }
      // A saved comparison can open directly, before any project or inbox list.
      // Only two primary-key lookups, with no JSON decoding or directory walk.
      const row = this.catalog.db.getFirstSync<{ bytes: number }>(
        "SELECT bytes FROM clips WHERE id=? AND state='ready' UNION ALL SELECT bytes FROM review WHERE id=? AND state='ready'",
        [id, id],
      );
      return row && row.bytes > 0 && file.size === row.bytes ? file.uri : null;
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
            if (playable) {
              this.finishRepair(clip.id);
            }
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
      await this.storeMovie(clip.id, file, bytes, () => this.catalog.stage(clip));
      await this.catalog.setState(clip.id, 'ready');
      this.changed();
      return { ...clip, local: true, cloud: false };
    });
  }

  private async storeMovie(id: string, file: File, bytes: number, stage: () => Promise<void>) {
    const disposable = file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/'));
    const destination = new File(this.root, id + (disposable ? '.incoming' : '.copy'));
    if (Paths.availableDiskSpace < (disposable ? 0 : bytes) + 1024 * 1024) {
      throw new Error('Storage full');
    }
    this.assertCurrent();
    await stage();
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
    await destination.move(this.movie(id));
  }

  importForReview(source: ImportSource): Promise<ReviewClip> {
    return this.run(async () => {
      const file = new File(source.uri);
      const clip: ReviewClip = {
        id: randomUUID().toLowerCase(),
        filmedMs: source.recordedAt == null ? null : Math.round(source.recordedAt),
        addedAt: Date.now(),
        width: source.width,
        height: source.height,
        durationMs: Math.round(source.durationMs),
        bytes: file.size,
        outcome: null,
        project: null,
      };
      await this.storeMovie(clip.id, file, clip.bytes, () => stageReview(this.catalog.db, clip));
      await this.catalog.db.runAsync("UPDATE review SET state='ready' WHERE id=?", [clip.id]);
      notifyArchive();
      return clip;
    });
  }

  /** Undated videos never count as the same one: nothing tells two of them apart. */
  hasRecording({ uri, durationMs, recordedAt }: ImportSource) {
    return recordedAt == null
      ? Promise.resolve(false)
      : this.run(() => hasRecording(this, new File(uri).size, Math.round(durationMs), Math.round(recordedAt)));
  }

  reviewClips() {
    return this.run(async () => {
      const clips = await reviewClips(this.catalog.db);
      for (const clip of clips) {
        this.assertCurrent();
        const file = this.movie(clip.id);
        const knownMissing = this.damaged.has(clip.id);
        try {
          if (file.exists && file.size === clip.bytes) {
            this.damaged.delete(clip.id);
          } else {
            this.damaged.add(clip.id);
            clip.missing = true;
          }
          if (knownMissing !== !!clip.missing) {
            await this.catalog.db.runAsync('UPDATE review SET state=? WHERE id=?', [
              clip.missing ? 'missing' : 'ready',
              clip.id,
            ]);
            notifyArchive();
          }
        } catch {
          // A locked or unavailable file must not stop the rest of a review.
          clip.missing = true;
        }
      }
      return clips;
    });
  }

  /** When the send of each log was filmed, for the logs whose send is already in My attempts. */
  filedSends() {
    return this.run(() => filedSends(this.catalog.db));
  }

  reviewSummary() {
    return this.run(() => reviewSummary(this.catalog.db));
  }

  sessionVideos(session: Parameters<typeof sessionVideos>[1]) {
    return this.run(() => sessionVideos(this.catalog.db, session));
  }

  updateReview(ids: readonly string[], patch: ReviewPatch) {
    return this.run(async () => {
      await this.batch(ids, (id) => editReview(this.catalog.db, id, patch));
      notifyArchive();
    });
  }

  /** Labels accepted by the save itself land in the same transaction as the filing. */
  finishReview(ids: readonly string[], accepted?: ReadonlyMap<string, ReviewPatch>) {
    return this.change(ids, (id) => fileReview(this, id, accepted?.get(id)));
  }

  discardReview(id: string) {
    return this.run(async () => {
      await discardReview(this, id);
      notifyArchive();
    });
  }

  update(id: string, patch: AttemptEdit) {
    return this.change([id], () => this.edit(id, patch));
  }

  /** All of them or none. */
  change(ids: readonly string[], apply: (id: string) => Promise<void>) {
    return this.run(async () => {
      await this.batch(ids, apply);
      this.changed();
    });
  }

  /** Inside `change` only. */
  async edit(id: string, patch: AttemptEdit & Partial<AttemptProject>) {
    const row = await this.catalog.find(id);
    if (!row || !['ready', 'missing', 'remote'].includes(row.state)) {
      throw new Error('Missing clip');
    }
    const clip = readClip({ ...parseRow(row), ...patch, id });
    await this.catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  }

  private async batch(ids: readonly string[], apply: (id: string) => Promise<void>) {
    await this.catalog.db.execAsync('BEGIN IMMEDIATE');
    try {
      for (const id of new Set(ids)) {
        this.assertCurrent();
        await apply(id);
      }
      this.assertCurrent();
      await this.catalog.db.execAsync('COMMIT');
    } catch {
      await this.catalog.db.execAsync('ROLLBACK');
      throw new Error('Recording changes rolled back');
    }
  }

  attach(ids: string[], tickUuid: string | null, sessionId: string | null) {
    return this.change(ids, (id) => this.edit(id, { tickUuid, sessionId }));
  }

  /** Called on the archive queue, after validating the replacement against the synced digest. */
  async installDownload(id: string, copy: File, digest: string) {
    const row = await this.catalog.find(id);
    this.assertCurrent();
    if (row?.digest !== digest || !row.synced || !['remote', 'ready', 'missing'].includes(row.state)) {
      throw new Error('Recording changed');
    }
    const { bytes } = parseRow(row);
    const previous = this.movie(id);
    if (previous.exists) {
      // A prior install may already have completed its move before the app stopped.
      if (previous.size >= bytes) {
        throw new Error('Existing file');
      }
      // Keep the truncated bytes separate from camera and picker staging
      // until the verified replacement and its SQLite state are durable.
      const backup = new File(this.root, id + '.repair');
      if (backup.exists) {
        throw new Error('Existing recovery file');
      }
      await previous.move(backup);
      this.assertCurrent();
    }
    await copy.move(this.movie(id));
    await this.markDownloaded(id);
  }

  async markDownloaded(id: string) {
    await this.catalog.setState(id, 'ready');
    this.damaged.delete(id);
    this.finishRepair(id);
  }

  finishRepair(id: string) {
    const backup = new File(this.root, id + '.repair');
    if (backup.exists && this.uri(id)) {
      backup.delete();
    }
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

  private async recoverMovie(id: string, bytes: number): Promise<'ready' | 'missing' | null> {
    const file = this.movie(id);
    const copy = new File(this.root, id + '.copy');
    // Only an incomplete copy can be reclaimed. A camera take may be the only original.
    if (copy.exists && copy.size < bytes) {
      copy.delete();
    }
    const staged = copy.exists ? copy : new File(this.root, id + '.incoming');
    if (!file.exists && staged.exists && staged.size === bytes) {
      await staged.move(file);
    }
    if (file.exists && file.size === bytes) {
      return 'ready';
    }
    if (!file.exists && !staged.exists) {
      return null;
    }
    this.damaged.add(id);
    return 'missing';
  }

  async recover() {
    // No live transfers at first open. Transfers use fresh UUIDs, never the final movie path.
    try {
      for (const entry of new Directory(this.root).list()) {
        if (entry instanceof File && entry.name.startsWith('.transfer-') && validId(entry.name.slice(10))) {
          entry.delete();
        } else if (entry instanceof File && entry.name.endsWith('.repair') && validId(entry.name.slice(0, -7))) {
          this.finishRepair(entry.name.slice(0, -7));
        }
      }
    } catch {
      // A locked scratch file can be retried at next launch.
    }
    const missing = await this.catalog.db.getAllAsync<{ id: string }>(
      "SELECT id FROM clips WHERE state='missing' UNION ALL SELECT id FROM review WHERE state='missing'",
      [],
    );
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
          const recovered = await this.recoverMovie(clip.id, clip.bytes);
          if (recovered) {
            await this.catalog.setState(clip.id, recovered);
          } else {
            await this.catalog.db.runAsync("DELETE FROM clips WHERE id=? AND state='importing'", [clip.id]);
          }
        }
      } catch {
        // Keep the journal intent. One unavailable file must not lock the entire library.
      }
    }
    const inbox = await this.catalog.db.getAllAsync<{ id: string; bytes: number; state: string }>(
      "SELECT id,bytes,state FROM review WHERE state IN ('importing','removing')",
      [],
    );
    for (const { id, bytes, state } of inbox) {
      this.assertCurrent();
      try {
        if (state === 'removing') {
          await discardReview(this, id);
        } else {
          const recovered = await this.recoverMovie(id, bytes);
          if (recovered) {
            await this.catalog.db.runAsync('UPDATE review SET state=? WHERE id=?', [recovered, id]);
          } else {
            await this.catalog.db.runAsync("DELETE FROM review WHERE id=? AND state='importing'", [id]);
          }
        }
      } catch {
        // Keep the journal intent until this account can access the file again.
      }
    }
  }
}
