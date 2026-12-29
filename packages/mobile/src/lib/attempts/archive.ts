import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { openDatabaseAsync } from 'expo-sqlite';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { readLocalUserId } from '../local-user-id';
import { PersonalSync } from './personal-sync';
import { Catalog, parseRow, storedClip } from './catalog';
import { notifyArchive } from './changes';
import { recoverLateTakes } from './late-take';
import { Album } from './album';
import { Films, markFilm } from './films';
import { Links } from './links';
import { sameLinkedSource, VideoChanged } from './link-version';
import { openVideo, type OpenOptions } from './open-video';
import { withoutLostCopy } from './copies';
import { recoverArchive } from './recover';
import {
  discardReview,
  findRecording,
  editReview,
  fileReview,
  filedOutcomes,
  reviewClips,
  reviewSummary,
  stageReview,
  stageTurn,
  type ReviewClip,
  type ReviewPatch,
  type ReviewSave,
  type ReviewTurn,
} from './review';
import { sessionVideos } from './session-videos';
import {
  readClip,
  validId,
  type Attempt,
  type AttemptEdit,
  type AttemptProject,
  type AttemptQuery,
  type LibraryScope,
  type ImportSource,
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
  readonly links = new Links(this);
  readonly films = new Films(this);
  readonly album = new Album(this);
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

  /** `lastWork` runs after everything that was asked before, and must not reject. */
  close(lastWork?: () => Promise<void>) {
    this.retired = true;
    this.sync?.stop();
    this.links.close();
    this.album.close();
    return this.tail.then(lastWork).then(this.closeConnection);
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

  readonly damaged = new Set<string>();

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

  /** The way to the video for everything that shows, reads or cuts it. `uri` only knows files in Boardsesh. */
  openVideo(id: string, options: OpenOptions) {
    return openVideo(this, id, options);
  }

  /** False for one that isn't: a video that became a link has no file any more. */
  markDamaged(id: string): Promise<boolean> {
    return this.run(async () => {
      const row = await this.catalog.find(id);
      const isDamaged = row?.state === 'ready' && !row.link;
      if (isDamaged) {
        this.damaged.add(id);
        await this.catalog.setState(id, 'missing');
      }
      return isDamaged;
    });
  }

  list(query: AttemptQuery) {
    return this.run(async () => {
      const clips = await this.catalog.list(query);
      for (const [index, clip] of clips.entries()) {
        if (clip.link && !clip.isKept) {
          continue;
        }
        const file = this.movie(clip.id);
        try {
          if (clip.link) {
            clips[index] = await withoutLostCopy(this, clip);
            continue;
          }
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
  linkedIds(query: AttemptQuery) {
    return this.run(() => this.catalog.linkedIds(query));
  }
  extent(scope: LibraryScope) {
    return this.run(() => this.catalog.extent(scope));
  }
  usage() {
    return this.run(() => this.catalog.usage());
  }

  /** `isFilm`: filmed here just now, and on its way to the climber's photos. */
  importVideo(project: AttemptProject, source: ImportSource, { isFilm = false } = {}): Promise<Attempt> {
    return this.run(async () => {
      const file = new File(source.uri);
      const bytes = file.size;
      const durationMs = Math.round(source.durationMs);
      const clip = readClip({
        ...project,
        id: randomUUID(),
        attemptNumber: await this.catalog.nextNumber(project),
        recordedAt: Math.round(source.recordedAt ?? Date.now()),
        ...(source.recordedAt === undefined && { undated: { sessionId: null } }),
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
      await this.storeMovie(clip.id, file, bytes, async () => {
        await this.catalog.stage(clip);
        if (isFilm) {
          await markFilm(this.catalog, clip.id);
        }
      });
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

  /** A derived clip checks its original on this same queue, just before the first write.
   * matchesOriginal must read the catalogue directly, never enqueue another archive job. */
  importForReview(source: ImportSource, turn?: ReviewTurn): Promise<ReviewClip> {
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
        ...(turn ? { needsConfirmation: true } : {}),
      };
      await this.storeMovie(clip.id, file, clip.bytes, () =>
        turn ? stageTurn(this, clip, turn) : stageReview(this.catalog.db, clip),
      );
      await this.catalog.db.runAsync("UPDATE review SET state='ready' WHERE id=?", [clip.id]);
      notifyArchive();
      return clip;
    });
  }

  /** Undated videos never count as the same one: nothing tells two of them apart. */
  async findRecording({ uri, width, height, durationMs, recordedAt }: ImportSource) {
    if (recordedAt == null) {
      return null;
    }
    const filmed = { durationMs: Math.round(durationMs), filmedMs: Math.round(recordedAt) };
    return this.run(() => findRecording(this, { ...filmed, width, height, bytes: new File(uri).size }));
  }

  reviewClips() {
    return this.run(async () => {
      const clips = await reviewClips(this.catalog.db);
      for (const clip of clips) {
        this.assertCurrent();
        // Whoever finds a copy that the climber keeps next to the link asks `uri` first.
        if (clip.link) {
          continue;
        }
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
            const state = clip.missing ? 'missing' : 'ready';
            await this.catalog.db.runAsync('UPDATE review SET state=? WHERE id=?', [state, clip.id]);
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

  /** Which saved recordings can affect the results proposed in review. */
  filedOutcomes() {
    return this.run(() => filedOutcomes(this.catalog.db));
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

  /** Accepted labels and trims land in the same transaction as the filing. */
  async finishReview(ids: readonly string[], accepted?: ReadonlyMap<string, ReviewSave>) {
    // Ask Photos outside the transaction. fileReview verifies the version again inside it.
    const linked = ids.filter((id) => accepted?.get(id)?.trimRevision);
    if (linked.length) {
      const seen = await this.links.look(linked);
      if (linked.some((id) => !seen.has(id))) {
        throw new VideoChanged();
      }
    }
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

  /** They said yes to this one after an edit in their photos. An edit that came in since is one they didn't see. */
  sawEdit(attempt: Attempt) {
    return this.change([attempt.id], async (id) => {
      const row = await this.catalog.find(id);
      if (row && sameLinkedSource(attempt, parseRow(row))) {
        await this.edit(id, { isResetByEdit: undefined });
      }
    });
  }

  /** All of them or none. */
  change(ids: readonly string[], apply: (id: string) => Promise<void>) {
    return this.run(async () => {
      await this.batch(ids, apply);
      this.changed();
    });
  }

  /** Inside `change` only. */
  async edit(id: string, patch: AttemptEdit & Partial<AttemptProject> & Pick<Attempt, 'isResetByEdit'>) {
    const row = await this.catalog.find(id);
    if (!row || !['ready', 'missing', 'remote'].includes(row.state)) {
      throw new Error('Missing clip');
    }
    // Whoever saves a trim or a crop has seen the video as it is now.
    const isSeen = 'startMs' in patch || 'endMs' in patch || 'crop' in patch;
    const clip = readClip({ ...storedClip(row), ...patch, id, ...(isSeen && { isResetByEdit: undefined }) });
    await this.catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
    if (row.checkFinishBeforePost && patch.outcome) {
      await this.catalog.db.runAsync('DELETE FROM post_finish_checks WHERE id=?', [id]);
    }
  }

  private batch(ids: readonly string[], apply: (id: string) => Promise<void>) {
    return this.transaction(async () => {
      for (const id of new Set(ids)) {
        this.assertCurrent();
        await apply(id);
      }
    });
  }

  /** Inside `run` only. */
  async transaction<Result>(task: () => Promise<Result>): Promise<Result> {
    await this.catalog.db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await task();
      this.assertCurrent();
      await this.catalog.db.execAsync('COMMIT');
      return result;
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

  recover() {
    return recoverArchive(this);
  }
}
