import { DurableObject } from 'cloudflare:workers';
import { ATTEMPT_MS, DAY, type Env, PART_LINK_MS, PART_SIZE, sourceKey, UPLOAD_MS } from './env';
import { issue } from './grants';
import { type Edit, sameEdit } from './edit';
import { encode, type FailureReason, type Media } from './encode';
import { listPlaybackObjects } from './playback';

// What began the video. Kept until deletion, so a begin or a part that comes
// again later still finds its video, and a take-down lasts through encoding.
// Objects stored before this, edits, media and reasons existed lack those fields.
type Begun = {
  id: string;
  sizeBytes?: number;
  edit?: Edit | null;
  /** The encoder refuses any other shape. For videos on a climb, never for a pilot clip. */
  portraitOnly?: boolean;
  grant?: string;
  hidden?: boolean;
};
type Upload = Begun & {
  status: 'uploading';
  uploadId: string;
  sizeBytes: number;
  grant: string;
  expires?: number;
  parts?: Record<number, R2UploadedPart>;
  /** How often each part was sent. Never starts over. */
  copies?: Record<number, number>;
};
type State =
  | Upload
  | (Begun & { status: 'processing'; since: number; attempts: number })
  | (Begun & { status: 'ready'; generation: string; media?: Media })
  | (Begun & { status: 'failed'; reason?: FailureReason })
  | (Begun & { status: 'deleted' });

const begun = ({ id, sizeBytes, edit, portraitOnly, grant, hidden }: State): Begun => ({
  id,
  sizeBytes,
  edit,
  portraitOnly,
  grant,
  hidden,
});
const partCount = (sizeBytes: number) => Math.ceil(sizeBytes / PART_SIZE);
const partsOf = ({ parts }: Upload) => Object.keys(parts ?? {}).map(Number);
const isWhole = (upload: Upload) => partsOf(upload).length === partCount(upload.sizeBytes);
// Every copy of a part is stored under a number of its own. A phone can send the
// same part twice at once, and under one number R2 keeps only the copy it stored
// last, which need not be the one we heard about last. Completion names the first
// copy of each part, and R2 drops the rest. R2 allows 10,000 numbers, with gaps,
// and joins the parts in their order.
const COPIES = 300;
const numberOf = (part: number, copy: number) => (part - 1) * COPIES + 1 + (copy % COPIES);
// R2: "One or more of the specified parts could not be found."
const isPartGone = (error: unknown) => error instanceof Error && error.message.endsWith('(10025)');
const DISPATCH_RETRY = 15_000;
const COMPLETE_RETRY = 15_000;
const CLEANUP_RETRY = 5 * 60_000;
const WATCHDOG = ATTEMPT_MS + 120_000;

// One object per stable video ID. Serialize short state changes only: deletion
// and status requests must remain available while FFmpeg is running.
export class VideoJob extends DurableObject<Env> {
  private running?: Promise<void>;

  private state() {
    return this.ctx.storage.get<State>('video');
  }

  private async save(state: State, delay: number) {
    await this.ctx.storage.transaction(async (transaction) => {
      await transaction.put('video', state);
      await transaction.setAlarm(Date.now() + delay);
    });
  }

  // Asking again changes nothing. It answers with fresh links and what is there. So a
  // video that began before `portraitOnly` existed goes on without it, in any shape.
  async begin(id: string, sizeBytes: number, edit: Edit | null, portraitOnly: boolean) {
    return this.ctx.blockConcurrencyWhile(async () => {
      let state = await this.state();
      if (!state) {
        const { uploadId } = await this.env.SOURCES.createMultipartUpload(sourceKey(id));
        const grant = crypto.randomUUID();
        const expires = Date.now() + UPLOAD_MS;
        state = { id, status: 'uploading', sizeBytes, edit, portraitOnly, uploadId, grant, expires };
        await this.save(state, UPLOAD_MS);
      }
      if (
        state.status === 'deleted' ||
        !state.grant ||
        state.sizeBytes !== sizeBytes ||
        !sameEdit(state.edit ?? null, edit)
      ) {
        return null;
      }
      const base = await issue(this.env, 'part', id, state.grant, PART_LINK_MS);
      const numbers = Array.from({ length: partCount(sizeBytes) }, (_, index) => index + 1);
      return {
        partUrls: numbers.map((part) => base + '/' + part),
        uploadedParts: state.status === 'uploading' ? partsOf(state) : numbers,
      };
    });
  }

  /** Where a part goes, or the tag of the copy that is here already. Null when nobody may send it. */
  async partSession(grant: string, part: number) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (!state || state.status === 'deleted' || state.grant !== grant || !state.sizeBytes) {
        return null;
      }
      const { sizeBytes } = state;
      if (part > partCount(sizeBytes)) {
        return null;
      }
      if (state.status !== 'uploading') {
        return { sizeBytes, etag: 'complete' };
      }
      const stored = state.parts?.[part];
      if (stored) {
        return { sizeBytes, etag: stored.etag };
      }
      const copy = state.copies?.[part] ?? 0;
      await this.ctx.storage.put<State>('video', { ...state, copies: { ...state.copies, [part]: copy + 1 } });
      return { sizeBytes, uploadId: state.uploadId, partNumber: numberOf(part, copy) };
    });
  }

  /** Remember a stored part. The last one completes the upload, so the phone has nothing left to say. */
  async recordPart(part: number, stored: R2UploadedPart) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (!state || state.status === 'deleted') {
        return false;
      }
      if (state.status !== 'uploading' || state.parts?.[part]) {
        return true;
      }
      const upload = { ...state, parts: { ...state.parts, [part]: stored } };
      if (!isWhole(upload)) {
        await this.ctx.storage.put('video', upload);
        return true;
      }
      // Arm the retry first. The phone gets its answer for this part either way,
      // and an error thrown in here would restart the whole object.
      await this.save(upload, COMPLETE_RETRY);
      await this.complete(upload).catch(() => undefined);
      return true;
    });
  }

  async finish() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (!state || state.status === 'deleted') {
        return null;
      }
      if (state.status !== 'uploading') {
        return { status: state.status };
      }
      return isWhole(state) ? this.complete(state) : null;
    });
  }

  /** Null when the phone has to send the parts again. */
  private async complete(upload: Upload) {
    const object = await this.assemble(upload);
    if (!object) {
      return null;
    }
    if (object.size !== upload.sizeBytes) {
      await this.save({ ...begun(upload), status: 'failed', reason: 'internal' }, DAY);
      return { status: 'failed' };
    }
    // Persist the retry alarm before dispatch so a lost response is safe.
    await this.save({ ...begun(upload), status: 'processing', since: Date.now(), attempts: 0 }, DISPATCH_RETRY);
    await this.dispatch(upload.id);
    return { status: 'processing' };
  }

  private async assemble(upload: Upload) {
    const { id, uploadId, parts = {}, expires = Date.now() + UPLOAD_MS } = upload;
    const key = sourceKey(id);
    // Completion may have succeeded before the previous invocation stopped.
    const finished = await this.env.SOURCES.head(key);
    if (finished) {
      return finished;
    }
    try {
      return await this.env.SOURCES.resumeMultipartUpload(key, uploadId).complete(Object.values(parts));
    } catch (error) {
      if (!isPartGone(error)) {
        throw error;
      }
      // Asking again would fail in the same way for ever, and R2 does not say
      // which part it misses. Without any written down, begin asks for them all.
      await this.save({ ...upload, parts: {} }, expires - Date.now());
      return null;
    }
  }

  private async dispatch(id: string) {
    try {
      await this.env.ENCODE.send(id);
    } catch {
      // The Durable Object alarm retries even if the Queue is unavailable.
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + WATCHDOG);
  }

  async status() {
    const state = await this.state();
    switch (state?.status) {
      case 'ready':
        return { status: state.status, generation: state.generation, media: state.media };
      case 'failed':
        return { status: state.status, reason: state.reason };
      default:
        return { status: state?.status ?? 'missing' };
    }
  }

  /** Null when nobody can watch it. */
  async playback() {
    const state = await this.state();
    if (state?.status !== 'ready' || state.hidden) {
      return null;
    }
    return { url: (await issue(this.env, 'play', state.id, state.generation, 300000)) + '/master.m3u8' };
  }

  /** Asked for every file somebody plays, so links that are out end with a take-down or a delete. */
  async isPlayable(generation: string, evenHidden: boolean) {
    const state = await this.state();
    return state?.status === 'ready' && state.generation === generation && (evenHidden || !state.hidden);
  }

  async setHidden(hidden: boolean) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (state) {
        await this.ctx.storage.put<State>('video', { ...state, hidden });
      }
      return { status: state?.status ?? 'missing' };
    });
  }

  async processVideo() {
    this.running ??= this.runAttempt().finally(() => {
      this.running = undefined;
    });
    await this.running;
  }

  private async runAttempt() {
    const job = await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (state?.status !== 'processing') {
        return;
      }
      if (state.attempts >= 4) {
        await this.save({ ...begun(state), status: 'failed', reason: 'internal' }, DAY);
        return;
      }
      const next = { ...state, attempts: state.attempts + 1 };
      await this.save(next, WATCHDOG);
      return next;
    });
    if (!job) {
      return;
    }
    const container = this.ctx.container;
    if (!container) {
      throw new Error('Encoder binding missing');
    }
    const generation = crypto.randomUUID();
    const wanted = { edit: job.edit ?? null, portraitOnly: job.portraitOnly ?? false };
    const result = await encode(this.env, container, job.id, generation, wanted);
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (state?.status !== 'processing' || state.attempts !== job.attempts) {
        return;
      }
      if (result.status === 'ready') {
        await this.save({ ...begun(state), status: 'ready', generation, media: result.media }, DAY);
      } else {
        await this.save({ ...begun(state), status: 'failed', reason: result.reason }, DAY);
      }
    });
  }

  // The tombstone survives cleanup, including a cancelled begin arriving late.
  async discard(id: string) {
    return this.ctx.blockConcurrencyWhile(async () => this.remove(id, await this.state()));
  }

  private async remove(id: string, state?: State) {
    await this.save({ id, status: 'deleted' }, WATCHDOG);
    if (state?.status === 'uploading') {
      // An already closed multipart handle can fail abort. R2 also expires
      // abandoned multipart uploads independently of these object deletes.
      await this.env.SOURCES.resumeMultipartUpload(sourceKey(id), state.uploadId)
        .abort()
        .catch(() => undefined);
    }
    await this.clean(id);
    return { status: 'deleted' };
  }

  private async clean(id: string, keep?: string) {
    await this.env.SOURCES.delete(sourceKey(id));
    const prefix = id + '/';
    const objects = await listPlaybackObjects(this.env.PLAYBACK, prefix);
    const stale = objects.map((object) => object.key).filter((key) => !keep || !key.startsWith(prefix + keep + '/'));
    if (stale.length) {
      await this.env.PLAYBACK.delete(stale);
    }
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (!state) {
        return;
      }
      if (state.status === 'uploading') {
        if (isWhole(state) && Date.now() < (state.expires ?? 0)) {
          await this.ctx.storage.setAlarm(Date.now() + COMPLETE_RETRY);
          await this.complete(state).catch(() => undefined);
        } else {
          await this.remove(state.id, state);
        }
        return;
      }
      if (state.status === 'processing') {
        if (state.attempts >= 4 || Date.now() - state.since > DAY) {
          await this.save({ ...begun(state), status: 'failed', reason: 'internal' }, DAY);
        } else {
          await this.ctx.storage.setAlarm(Date.now() + DISPATCH_RETRY);
          await this.dispatch(state.id);
        }
        return;
      }
      // The backend can already have forgotten a deleted clip. Arm the next
      // sweep before contacting R2, even if an outage outlasts automatic retries.
      await this.ctx.storage.setAlarm(Date.now() + CLEANUP_RETRY);
      try {
        await this.clean(state.id, state.status === 'ready' ? state.generation : undefined);
      } catch {
        return;
      }
      await this.ctx.storage.deleteAlarm();
    });
  }
}
