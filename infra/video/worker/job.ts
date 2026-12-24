import { DurableObject } from 'cloudflare:workers';
import { ATTEMPT_MS, DAY, type Env, PART_SIZE, sourceKey } from './env';
import { issue } from './grants';
import { type Edit, sameEdit } from './edit';
import { encode, type FailureReason, type Media } from './encode';
import { listPlaybackObjects } from './playback';

// Objects stored before edits, media and reasons existed lack those fields.
type Upload = { status: 'uploading'; uploadId: string; sizeBytes: number; grant: string; edit?: Edit | null };
type State = { id: string } & (
  | Upload
  | { status: 'processing'; since: number; attempts: number; edit?: Edit | null }
  | { status: 'ready'; generation: string; media?: Media }
  | { status: 'failed'; reason?: FailureReason }
  | { status: 'deleted' }
);
const DISPATCH_RETRY = 15_000;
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

  async begin(id: string, sizeBytes: number, edit: Edit | null) {
    return this.ctx.blockConcurrencyWhile(async () => {
      let state = await this.state();
      if (!state) {
        const upload = await this.env.SOURCES.createMultipartUpload(sourceKey(id));
        state = { id, status: 'uploading', sizeBytes, edit, uploadId: upload.uploadId, grant: crypto.randomUUID() };
        await this.save(state, DAY);
      }
      if (state.status !== 'uploading' || state.sizeBytes !== sizeBytes || !sameEdit(state.edit ?? null, edit)) {
        return null;
      }
      const base = await issue(this.env, 'part', id, state.grant, 3600000);
      return {
        partUrls: Array.from({ length: Math.ceil(sizeBytes / PART_SIZE) }, (_, index) => base + '/' + (index + 1)),
      };
    });
  }

  async uploadSession(grant: string) {
    const state = await this.state();
    return state?.status === 'uploading' && state.grant === grant
      ? { uploadId: state.uploadId, sizeBytes: state.sizeBytes }
      : null;
  }

  async finish(etags: string[]) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (!state || state.status === 'deleted') {
        return null;
      }
      if (state.status !== 'uploading') {
        return { status: state.status };
      }
      if (etags.length !== Math.ceil(state.sizeBytes / PART_SIZE)) {
        return null;
      }
      const key = sourceKey(state.id);
      // Completion may have succeeded before the previous invocation stopped.
      const object =
        (await this.env.SOURCES.head(key)) ??
        (await this.env.SOURCES.resumeMultipartUpload(key, state.uploadId).complete(
          etags.map((etag, index) => ({ partNumber: index + 1, etag: etag.replace(/^"|"$/g, '') })),
        ));
      if (object.size !== state.sizeBytes) {
        await this.save({ id: state.id, status: 'failed', reason: 'internal' }, DAY);
        return { status: 'failed' };
      }
      // Persist the retry alarm before dispatch so a lost response is safe.
      const { edit } = state;
      await this.save({ id: state.id, status: 'processing', since: Date.now(), attempts: 0, edit }, DISPATCH_RETRY);
      await this.dispatch(state.id);
      return { status: 'processing' };
    });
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

  async playback() {
    const state = await this.state();
    if (state?.status !== 'ready') {
      return null;
    }
    return { url: (await issue(this.env, 'play', state.id, state.generation, 300000)) + '/master.m3u8' };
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
        await this.save({ id: state.id, status: 'failed', reason: 'internal' }, DAY);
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
    const result = await encode(this.env, container, job.id, generation, job.edit ?? null);
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.state();
      if (state?.status !== 'processing' || state.attempts !== job.attempts) {
        return;
      }
      if (result.status === 'ready') {
        await this.save({ id: job.id, status: 'ready', generation, media: result.media }, DAY);
      } else {
        await this.save({ id: job.id, status: 'failed', reason: result.reason }, DAY);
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
        await this.remove(state.id, state);
        return;
      }
      if (state.status === 'processing') {
        if (state.attempts >= 4 || Date.now() - state.since > DAY) {
          await this.save({ id: state.id, status: 'failed', reason: 'internal' }, DAY);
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
