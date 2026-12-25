import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { videoBuckets } from '../../infra/cloudflare/video-buckets';
import { ATTEMPT_MS, DAY, MAX_OUTPUT_SIZE, MAX_SIZE, PART_SIZE } from '../../infra/video/worker/env';
import config from '../../infra/video/wrangler.json';
import { edit, files, fixture, id, media } from './fixtures/video-worker';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

afterEach(() => vi.restoreAllMocks());

describe('private beta Worker', () => {
  it('binds only the declared private buckets and keeps the queue bounded', () => {
    const buckets = videoBuckets({} as Parameters<typeof videoBuckets>[0]);
    for (const { bucket_name } of config.r2_buckets) {
      expect(buckets.find((bucket) => bucket.name === bucket_name)).toMatchObject({
        customDomain: null,
        r2DevDomainEnabled: false,
      });
    }
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.queues.consumers[0]).toMatchObject({
      queue: config.queues.producers[0].queue,
      max_batch_size: 1,
      max_concurrency: 2,
      max_retries: 3,
    });
  });

  it('lets an encode that is running end before a deploy restarts its Durable Object', () => {
    // Wrangler drops the delay without a word in any other mode.
    const { mode, max_delay } = config.durable_objects.code_update_strategy;
    expect(mode).toBe('deferred');
    // The container still has to start before an attempt, and to stop after it.
    expect(max_delay * 1000).toBeGreaterThanOrEqual(ATTEMPT_MS + 120_000);
  });

  it('fails closed without service credentials, at other origins and outside size limits', async () => {
    const { call, request, env } = fixture();
    expect((await call('begin', { sizeBytes: 4 }, 'other')).status).toBe(404);
    for (const sizeBytes of [0, 1.5, MAX_SIZE + 1]) {
      expect((await call('begin', { sizeBytes })).status).toBe(404);
    }
    expect((await request('https://example.org/')).status).toBe(503);
    env.HOSTED_BETA_SERVICE_TOKEN = '';
    expect((await call('status')).status).toBe(503);
  });

  it('requires the expected part sizes and count, an authorized role and an unexpired grant', async () => {
    const { begin, call, put, request } = fixture();
    const urls = await begin(PART_SIZE + 4);
    expect(urls).toHaveLength(2);
    expect((await request(urls[0])).status).toBe(404);
    expect((await put(urls[0], 'clip')).status).toBe(400);
    expect((await put(urls[1], 'clip')).headers.get('etag')).toMatch(/^"t{170}\d+"$/);
    expect((await call('finish', { etags: ['tag-2'] })).status).toBe(404);
    expect((await put(urls[1].replace('/part/', '/output/'), 'clip')).status).toBe(404);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY - 1000);
    expect((await put(urls[1], 'clip')).status).toBe(200);
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY + 1000);
    expect((await put(urls[1], 'clip')).status).toBe(404);
  });

  it('completes once, plays relative HLS URLs with ranges, and expires access', async () => {
    const { finish, put, call, consume, send, request, transcode, ack, sources, job, playback } = fixture();
    await finish();
    expect((await call('finish', { etags: ['tag-1'] })).status).toBe(200);
    expect((await call('playback')).status).toBe(404);
    expect(send).toHaveBeenCalledExactlyOnceWith(id);
    await Promise.all([consume(), consume()]);
    expect(transcode).toHaveBeenCalledOnce();
    expect(ack).toHaveBeenCalledTimes(2);
    const { url } = await (await call('playback')).json();
    const playlist = await request(url);
    expect(playlist.headers.get('cache-control')).toContain('no-store');
    expect(await playlist.text()).toBe('master.m3u8');
    const segment = new URL('v360_000.ts', url).href;
    const partial = await request(segment, { headers: { Range: 'bytes=1-2' } });
    expect(partial.status).toBe(206);
    expect(await partial.text()).toBe('36');
    expect((await request(segment, { method: 'HEAD' })).headers.get('content-type')).toBe('video/mp2t');
    const movie = await request(new URL('video-720.mp4', url).href, { headers: { Range: 'bytes=1-2' } });
    expect([movie.status, movie.headers.get('content-type')]).toEqual([206, 'video/mp4']);
    expect((await put(segment, 'clip')).status).toBe(404);
    expect((await request(url.replace('/play/', '/source/'))).status).toBe(404);
    await job.alarm();
    expect(sources.contents.size).toBe(0);
    expect(playback.contents.size).toBe(files.length);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    expect((await request(segment)).status).toBe(404);
    await call('delete');
    expect(playback.contents.size).toBe(0);
    expect((await call('playback')).status).toBe(404);
  });

  it('recovers a lost dispatch quickly, retries partial output, and fails invalid media', async () => {
    const { call, finish, consume, job, transcode, send, storage, ack, container } = fixture();
    send.mockRejectedValueOnce(new Error('offline'));
    await finish();
    expect(storage.setAlarm.mock.lastCall?.[0]).toBeLessThanOrEqual(Date.now() + 15_000);
    await job.alarm();
    expect(send).toHaveBeenCalledTimes(2);
    transcode.mockResolvedValueOnce(Response.json({ files, media }));
    await expect(consume()).rejects.toThrow('Missing output');
    expect(ack).not.toHaveBeenCalled();
    expect(container.destroy).toHaveBeenCalledOnce();
    transcode.mockResolvedValueOnce(Response.json({ reason: 'too_long' }, { status: 422 }));
    await consume();
    expect(await (await call('status')).json()).toEqual({ status: 'failed', reason: 'too_long' });
    expect((await call('playback')).status).toBe(404);
  });

  it('hands the edit to the encoder and reports what came back', async () => {
    const { finish, consume, call, transcode, playback } = fixture();
    await finish(edit);
    await consume();
    expect(transcode.mock.lastCall?.[2]).toEqual(edit);
    const status = await (await call('status')).json();
    expect(status).toEqual({ status: 'ready', generation: expect.any(String), media });
    expect(playback.contents.has([id, status.generation, 'video-720.mp4'].join('/'))).toBe(true);
  });

  it('encodes the whole clip without an edit and refuses a changed or malformed one', async () => {
    const { finish, consume, begin, call, transcode } = fixture();
    for (const malformed of [
      {},
      'all of it',
      { ...edit, trimStartMs: -1 },
      { ...edit, trimEndMs: edit.trimStartMs },
      { ...edit, trimEndMs: undefined },
      { ...edit, muted: null },
      { ...edit, coverAtMs: 0.5 },
    ]) {
      expect((await call('begin', { sizeBytes: 4, edit: malformed })).status).toBe(404);
    }
    expect(await begin()).toHaveLength(1);
    expect((await call('begin', { sizeBytes: 4, edit })).status).toBe(404);
    await finish(null);
    await consume();
    expect(transcode.mock.lastCall?.[2]).toBeNull();
  });

  it('tells the encoder to take portrait only for a video that began that way, through every retry', async () => {
    const { call, finish, consume, transcode, status } = fixture();
    expect((await call('begin', { sizeBytes: 4, edit, portraitOnly: true })).status).toBe(200);
    // Begins again without it, like a backend from before this rule would.
    await finish(edit);
    transcode.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(consume()).rejects.toThrow('Encoder unavailable');
    transcode.mockResolvedValueOnce(Response.json({ reason: 'unreadable' }, { status: 422 }));
    await consume();
    expect(transcode.mock.calls.map(([, , , portraitOnly]) => portraitOnly)).toEqual([true, true]);
    expect(await status()).toEqual({ status: 'failed', reason: 'unreadable' });
  });

  it.each([
    ['a pilot clip', undefined],
    ['anything but true', 'yes'],
  ])('leaves every shape to %s, also when it is asked again with the rule', async (_what, portraitOnly) => {
    const { call, consume, put, transcode, status } = fixture();
    const [url] = (await (await call('begin', { sizeBytes: 4, portraitOnly })).json()).partUrls;
    expect((await call('begin', { sizeBytes: 4, portraitOnly: true })).status).toBe(200);
    await put(url, 'clip');
    await consume();
    expect(transcode.mock.lastCall?.[3]).toBe(false);
    expect(await status()).toMatchObject({ status: 'ready' });
  });

  it('has the same portrait rule in the encoder as in the app', () => {
    const encoder = readFileSync(new URL('../../infra/video/encoder/source.py', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../../packages/shared/video-edit/src/drawing.ts', import.meta.url), 'utf8');
    const [, width, height] = /^PORTRAIT = \((\d+), (\d+)\)$/m.exec(encoder)!;
    expect(app).toContain(`DRAWN_FRAME: Size = { width: ${width}, height: ${height} }`);
    const [, tolerance] = /^PORTRAIT_TOLERANCE = ([\d.]+)$/m.exec(encoder)!;
    expect(app).toContain(`const NEARLY = ${tolerance};`);
  });

  it('stores a full minute at 1080 and has the same file limit as the encoder', async () => {
    const { finish, consume, request, transcode } = fixture();
    await finish();
    const statuses: number[] = [];
    transcode.mockImplementationOnce(async (_source, output) => {
      for (const size of [34 * 1024 * 1024, 64 * 1024 * 1024 + 1]) {
        const headers = { 'Content-Length': String(size) };
        statuses.push((await request(output + '/video-1080.mp4', { method: 'PUT', headers, body: 'movie' })).status);
      }
      return Response.json({ reason: 'unreadable' }, { status: 422 });
    });
    await consume();
    expect(statuses).toEqual([204, 413]);
    const encoder = readFileSync(new URL('../../infra/video/encoder/encode.py', import.meta.url), 'utf8');
    const [, factors] = /^MAX_OBJECT_BYTES = ([\d* ]+)$/m.exec(encoder)!;
    expect(factors.split('*').reduce((product, factor) => product * Number(factor), 1)).toBe(MAX_OUTPUT_SIZE);
  });

  it('never publishes output that does not match its description', async () => {
    const { finish, consume, transcode, call } = fixture();
    await finish();
    for (const output of [
      { files },
      { files, media: { ...media, durationMs: 0 } },
      { files, media: { ...media, width: 1080, height: 1920 } },
      { files: files.filter((name) => name !== 'poster-small.jpg'), media },
    ]) {
      transcode.mockResolvedValueOnce(Response.json(output));
      await expect(consume()).rejects.toThrow('Invalid output manifest');
    }
    await consume();
    expect(await (await call('status')).json()).toEqual({ status: 'failed', reason: 'internal' });
  });

  it('keeps working with state stored before edits, media and reasons', async () => {
    const { consume, call, storage, sources, transcode } = fixture();
    storage.state = { id, status: 'ready', generation: id };
    expect(await (await call('status')).json()).toEqual({ status: 'ready', generation: id });
    storage.state = { id, status: 'failed' };
    expect(await (await call('status')).json()).toEqual({ status: 'failed' });
    storage.state = { id, status: 'uploading', uploadId: 'multipart', sizeBytes: 4, grant: id };
    expect((await call('begin', { sizeBytes: 4 })).status).toBe(200);
    sources.contents.set('uploads/' + id, 'clip');
    storage.state = { id, status: 'processing', since: Date.now(), attempts: 0 };
    await consume();
    expect(transcode.mock.lastCall?.slice(2)).toEqual([null, false]);
    expect(await (await call('status')).json()).toMatchObject({ status: 'ready', media });
  });

  it('plays suffix ranges and distinguishes an invalid seek from an R2 outage', async () => {
    const { finish, consume, call, request, playback } = fixture();
    await finish();
    await consume();
    const { url } = await (await call('playback')).json();
    const segment = new URL('v360_000.ts', url).href;
    const seek = (range: string) => request(segment, { headers: { Range: range } });
    const suffix = await seek('bytes=-2');
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 9-10/11');
    expect(await suffix.text()).toBe('ts');
    const beyondEnd = await seek('bytes=999-');
    expect(beyondEnd.status).toBe(416);
    expect(beyondEnd.headers.get('content-range')).toBe('bytes */11');
    expect((await seek('bytes=0-1,3-4')).status).toBe(416);
    vi.spyOn(playback, 'get').mockImplementationOnce(() => {
      throw new Error('Unavailable');
    });
    expect((await seek('bytes=1-2')).status).toBe(503);
  });

  it('verifies every page and removes old attempts beyond a kept first page', async () => {
    const { finish, consume, call, job, playback } = fixture(2);
    await finish();
    await consume();
    expect(await job.status()).toMatchObject({ status: 'ready' });
    const activeFiles = [...playback.contents.keys()];
    playback.contents.set(id + '/earlier/poster.jpg', 'old output');
    await job.alarm();
    expect([...playback.contents.keys()]).toEqual(activeFiles);
    expect((await call('delete')).status).toBe(200);
    expect(playback.contents.size).toBe(0);
  });

  it('keeps a cleanup alarm through a storage outage after acknowledging deletion', async () => {
    const { call, job, playback, storage } = fixture();
    expect((await call('delete')).status).toBe(200);
    playback.contents.set(id + '/late/poster.jpg', 'late output');
    storage.setAlarm.mockClear();
    vi.spyOn(playback, 'list').mockImplementationOnce(() => {
      throw new Error('Unavailable');
    });
    await job.alarm();
    expect(storage.setAlarm.mock.lastCall?.[0]).toBeGreaterThan(Date.now());
    expect(storage.deleteAlarm).not.toHaveBeenCalled();
    expect(playback.contents.size).toBe(1);
    await job.alarm();
    expect(storage.deleteAlarm).toHaveBeenCalledOnce();
    expect(playback.contents.size).toBe(0);
  });

  it('keeps a tombstone across a late completion and removes late writes', async () => {
    const { finish, consume, call, job, transcode, playback } = fixture();
    await finish();
    transcode.mockImplementationOnce(async (_source, output) => {
      await call('delete');
      const prefix = new URL(output).pathname.split('/').slice(2, 4).join('/');
      for (const name of files) {
        playback.contents.set(prefix + '/' + name, name);
      }
      return Response.json({ files, media });
    });
    await consume();
    expect(await (await call('status')).json()).toEqual({ status: 'deleted' });
    expect((await call('begin', { sizeBytes: 4 })).status).toBe(404);
    await job.alarm();
    expect(playback.contents.size).toBe(0);
  });

  it('aborts an abandoned upload and refuses its old parts', async () => {
    const { begin, job, put, sources } = fixture();
    const [part] = await begin();
    await job.alarm();
    expect(sources.multipart.abort).toHaveBeenCalledOnce();
    expect((await put(part, 'clip')).status).toBe(404);
  });
});
