import { timingSafeEqual } from 'node:crypto';
import { expect, vi } from 'vitest';
import worker, { VideoJob } from '../../../infra/video/worker';
import type { Env } from '../../../infra/video/worker/env';
import config from '../../../infra/video/wrangler.json';

// The hosted video Worker over fake storage, queue and container. A test file that
// uses it has to mock `cloudflare:workers` itself, because mocks are per file.

Object.defineProperty(crypto.subtle, 'timingSafeEqual', { configurable: true, value: timingSafeEqual });

export const id = '5652e778-f426-4f24-bba9-a67603aa2038';
export const origin = config.vars.WORKER_ORIGIN;
export const token = 'test-only'.repeat(5);
export const playbackKey = 'plays-only'.repeat(4);
export const files = ['master.m3u8', 'poster.jpg', 'poster-small.jpg', 'v360.m3u8', 'v360_000.ts', 'video-720.mp4'];
export const media = { width: 720, height: 1280, durationMs: 4000, hasAudio: true };
export const edit = { trimStartMs: 1500, trimEndMs: 5500, muted: true, coverAtMs: null };

/** Like local R2: every stored part gets a tag of its own, and a part number holds only its last bytes. */
function bucket(pageSize = 1000) {
  const contents = new Map<string, string>();
  const parts = new Map<number, { etag: string; payload: string }>();
  let stored = 0;
  let isOpen = true;
  const head = (key: string) => (contents.has(key) ? { size: contents.get(key)!.length, key } : null);
  const requireOpen = () => {
    if (!isOpen) {
      throw new Error('The specified multipart upload does not exist. (10024)');
    }
  };
  const multipart = {
    abort: vi.fn(async () => {
      requireOpen();
      isOpen = false;
      parts.clear();
    }),
    uploadPart: vi.fn(async (partNumber: number, stream: ReadableStream) => {
      const payload = await new Response(stream).text();
      requireOpen();
      const etag = 't'.repeat(170) + ++stored;
      parts.set(partNumber, { etag, payload });
      return { partNumber, etag };
    }),
    complete: vi.fn(async (handles: { partNumber: number; etag: string }[]) => {
      requireOpen();
      const payload = handles
        .map(({ partNumber, etag }, index) => {
          const part = parts.get(partNumber);
          if (part?.etag !== etag || partNumber <= (handles[index - 1]?.partNumber ?? 0)) {
            throw new Error('One or more of the specified parts could not be found. (10025)');
          }
          return part.payload;
        })
        .join('');
      isOpen = false;
      contents.set('uploads/' + id, payload);
      return { size: payload.length };
    }),
  };
  return {
    contents,
    multipart,
    createMultipartUpload: () => ({ uploadId: 'multipart' }),
    resumeMultipartUpload: () => multipart,
    head,
    get(key: string, options: { range?: Headers }) {
      const body = contents.get(key);
      if (!body) {
        return null;
      }
      if (options.range?.get('range') === 'bytes=1-2') {
        return { ...head(key), range: { offset: 1, length: 2 }, body: body.slice(1, 3) };
      }
      if (options.range?.get('range') === 'bytes=-2') {
        return { ...head(key), range: { offset: body.length - 2, length: 2 }, body: body.slice(-2) };
      }
      if (options.range?.get('range') === 'bytes=999-') {
        throw new Error('The requested range is not satisfiable (10039)');
      }
      return { ...head(key), body };
    },
    async put(key: string, body: ReadableStream) {
      contents.set(key, await new Response(body).text());
    },
    list({ prefix, cursor }: { prefix: string; cursor?: string }) {
      const keys = [...contents.keys()].filter((key) => key.startsWith(prefix));
      const start = Number(cursor ?? 0);
      const next = start + pageSize;
      return { objects: keys.slice(start, next).map(head), truncated: next < keys.length, cursor: String(next) };
    },
    delete(keys: string | string[]) {
      for (const key of [keys].flat()) {
        contents.delete(key);
      }
    },
  };
}

type Context = Parameters<typeof worker.fetch>[2];

export function fixture(pageSize?: number) {
  const sources = bucket();
  const playback = bucket(pageSize);
  const send = vi.fn(async (_id: string) => {});
  const ack = vi.fn();
  const storage = {
    state: undefined as unknown,
    get: async () => structuredClone(storage.state),
    put: vi.fn(async (_key: string, state: unknown) => {
      storage.state = structuredClone(state);
    }),
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
    transaction: (action: (transaction: unknown) => Promise<void>) => action(storage),
  };
  const transcode = vi.fn(async (source: string, output: string, _edit: unknown, _portraitOnly: unknown) => {
    expect(await (await request(source)).text()).toBe('clip');
    for (const name of files) {
      expect((await put(output + '/' + name, name)).status).toBe(204);
    }
    return Response.json({ files, media });
  });
  const container = {
    images: { base: 'base' },
    start() {
      container.running = true;
    },
    running: false,
    destroy: vi.fn(() => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(),
    getTcpPort: () => ({
      fetch(url: string, options: { body: string }) {
        if (url.endsWith('/health')) {
          return new Response(null);
        }
        const { sourceUrl, outputBaseUrl, edit: requested, portraitOnly } = JSON.parse(options.body);
        return transcode(sourceUrl, outputBaseUrl, requested, portraitOnly);
      },
    }),
  };
  const env = {
    WORKER_ORIGIN: origin,
    HOSTED_BETA_SERVICE_TOKEN: token,
    HOSTED_BETA_PLAYBACK_KEY: playbackKey,
    SOURCES: sources,
    PLAYBACK: playback,
    VIDEOS: { getByName: () => job },
    ENCODE: { send },
  } as unknown as Env;
  // One at a time, like the real thing. Without that, no race would show here.
  let last: Promise<unknown> = Promise.resolve();
  /** An error inside restarts the real object, and drops every request it was working on. */
  const restart = vi.fn();
  function blockConcurrencyWhile(action: () => unknown) {
    const turn = last.then(action);
    last = turn.catch(restart);
    return turn;
  }
  const ctx = { storage, container, blockConcurrencyWhile };
  const waitUntil = vi.fn((_work: Promise<unknown>) => {});
  const Job = VideoJob as unknown as new (context: typeof ctx, bindings: Env) => VideoJob;
  const job = new Job(ctx, env);
  async function request(url: string, init?: RequestInit): Promise<Response> {
    return worker.fetch(new Request(url, init), env, { waitUntil } as unknown as Context);
  }
  function call(action: string, payload = {}, credential = token) {
    return request(origin + '/internal/videos/' + id + '/' + action, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + credential },
      body: JSON.stringify(payload),
    });
  }
  function put(url: string, body: string) {
    return request(url, { method: 'PUT', headers: { 'Content-Length': String(body.length) }, body });
  }
  async function reserve(sizeBytes = 4, requested?: unknown): Promise<{ partUrls: string[]; uploadedParts: number[] }> {
    return (await call('begin', { sizeBytes, edit: requested })).json();
  }
  const begin = async (sizeBytes?: number, requested?: unknown) => (await reserve(sizeBytes, requested)).partUrls;
  const status = async () => (await call('status')).json();
  async function finish(requested?: unknown) {
    const [url] = await begin(4, requested);
    const uploaded = await put(url, 'clip');
    expect(uploaded.status).toBe(200);
    const response = await call('finish', { etags: [uploaded.headers.get('etag')] });
    expect(await response.json()).toEqual({ status: 'processing' });
    return url;
  }
  function consume() {
    return worker.queue({ messages: [{ body: id, ack }] } as unknown as Parameters<typeof worker.queue>[0], env);
  }
  return {
    ack,
    begin,
    call,
    consume,
    container,
    env,
    finish,
    job,
    playback,
    put,
    request,
    reserve,
    restart,
    send,
    sources,
    status,
    storage,
    transcode,
    waitUntil,
  };
}
