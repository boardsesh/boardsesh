import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signPlayback } from '../../packages/backend/src/services/hosted-beta/playback-links';
import { DAY } from '../../infra/video/worker/env';
import { fixture, id, origin, playbackKey, token } from './fixtures/video-worker';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

beforeEach(() => {
  vi.stubEnv('HOSTED_BETA_WORKER_URL', origin);
  vi.stubEnv('HOSTED_BETA_SERVICE_TOKEN', token);
  vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', playbackKey);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A link as somebody with this key could make it. */
function forge(role: string, secret: string, { generation = randomUUID() as string, expires = Date.now() + DAY } = {}) {
  const directory = [role, id, generation, expires].join('/');
  const signature = createHmac('sha256', secret)
    .update('beta-v1/' + directory)
    .digest('hex');
  return [origin, directory, signature].join('/');
}

/** A finished video, and links to it that the real backend code signed. */
async function finished() {
  const world = fixture();
  await world.finish();
  await world.consume();
  const { generation } = await world.status();
  const sign = (change: Partial<Parameters<typeof signPlayback>[0]> = {}, now?: number) =>
    signPlayback({ id, generation, width: 720, height: 1280, hiddenAt: null, ...change }, now);
  const open = async (url: string) => (await world.request(url)).status;
  return { ...world, generation, sign, open };
}

describe('links from the backend', () => {
  it('open every file they name, and only the covers may be kept', async () => {
    const { sign, request } = await finished();
    const { hlsUrl, mp4Url, posterUrl, smallPosterUrl } = sign();
    const answers = await Promise.all(
      [hlsUrl, mp4Url, new URL('v360_000.ts', hlsUrl).href, posterUrl, smallPosterUrl].map(async (url) => {
        const { status, headers } = await request(url);
        return [status, headers.get('content-type'), headers.get('cache-control')];
      }),
    );
    expect(answers).toEqual([
      [200, 'application/vnd.apple.mpegurl', 'private, no-store'],
      [200, 'video/mp4', 'private, no-store'],
      [200, 'video/mp2t', 'private, no-store'],
      [200, 'image/jpeg', 'private, max-age=3600'],
      [200, 'image/jpeg', 'private, max-age=3600'],
    ]);
  });

  it('end on time, and name one video and one encoding of it', async () => {
    const { sign, open, generation, playback } = await finished();
    const { hlsUrl, expiresAt } = sign();
    expect(await open(hlsUrl)).toBe(200);
    expect(await open(hlsUrl.replace(generation, randomUUID()))).toBe(404);
    expect(await open(hlsUrl.replace(id, randomUUID()))).toBe(404);
    expect(await open(hlsUrl.replace(String(Date.parse(expiresAt)), String(Date.parse(expiresAt) + DAY)))).toBe(404);
    expect(await open(hlsUrl.replace('/play/', '/review/'))).toBe(404);
    // Signed well, but for files of an earlier attempt that are not cleaned up yet.
    const earlier = randomUUID();
    playback.contents.set([id, earlier, 'master.m3u8'].join('/'), 'earlier');
    expect(await open(sign({ generation: earlier }).hlsUrl)).toBe(404);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt) - 1);
    expect(await open(hlsUrl)).toBe(200);
    now.mockReturnValue(Date.parse(expiresAt));
    expect(await open(hlsUrl)).toBe(404);
  });

  it('do not get in the way of the link that the pilot gets from the Worker', async () => {
    const { call, open } = await finished();
    const { url } = await (await call('playback')).json();
    expect(await open(url)).toBe(200);
  });
});

describe('the two keys', () => {
  it('never open each other’s doors', async () => {
    const { request, put, open, generation, call, sources, playback } = await finished();
    // Watching takes the playback key.
    for (const role of ['play', 'review']) {
      expect(await open(forge(role, playbackKey, { generation }) + '/master.m3u8')).toBe(200);
      expect(await open(forge(role, token, { generation }) + '/master.m3u8')).toBe(404);
    }
    // Reading the source, writing files and sending parts take the service token.
    sources.contents.set('uploads/' + id, 'clip');
    expect(await open(forge('source', token) + '/input')).toBe(200);
    expect(await open(forge('source', playbackKey) + '/input')).toBe(404);
    const before = playback.contents.size;
    expect((await put(forge('output', playbackKey, { generation }) + '/evil.mp4', 'evil')).status).toBe(404);
    expect(playback.contents.size).toBe(before);
    expect((await put(forge('output', token, { generation }) + '/more.mp4', 'more')).status).toBe(204);
    const upload = fixture();
    const [part] = await upload.begin();
    const [, , , grant, expires] = new URL(part).pathname.split('/');
    const forged = (secret: string) => forge('part', secret, { generation: grant, expires: Number(expires) }) + '/1';
    expect((await upload.put(forged(playbackKey), 'clip')).status).toBe(404);
    expect(forged(token)).toBe(part);
    expect((await upload.put(part, 'clip')).status).toBe(200);
    // And only the service token may give orders.
    expect((await call('status', {}, playbackKey)).status).toBe(404);
    expect((await call('delete', {}, playbackKey)).status).toBe(404);
    // A role nobody knows is signed with the service token, and does nothing.
    expect((await request(forge('watch', token, { generation }) + '/master.m3u8')).status).toBe(404);
  });

  it.each(['', 'k'.repeat(31), undefined])('stop playback alone when that key is %j', async (key) => {
    const { env, begin, put, consume, status, call, request } = fixture();
    env.HOSTED_BETA_PLAYBACK_KEY = key as string;
    const [part] = await begin();
    expect((await put(part, 'clip')).status).toBe(200);
    await consume();
    const { status: now, generation } = await status();
    expect(now).toBe('ready');
    for (const guess of [key || 'x', 'undefined', token]) {
      expect((await request(forge('play', guess, { generation }) + '/master.m3u8')).status).toBe(503);
    }
    expect((await call('playback')).status).toBe(503);
  });
});

describe('taking a video down', () => {
  it('ends links that are out, except for its climber, and can be undone', async () => {
    const { call, sign, open, request, playback } = await finished();
    const links = sign();
    const forOwner = sign({ hiddenAt: new Date() });
    const fileCount = playback.contents.size;
    expect(await (await call('hide')).json()).toEqual({ status: 'ready' });
    expect(await open(links.hlsUrl)).toBe(404);
    expect(await open(links.posterUrl)).toBe(404);
    expect((await call('playback')).status).toBe(404);
    expect(await open(forOwner.hlsUrl)).toBe(200);
    const cover = await request(forOwner.posterUrl);
    expect([cover.status, cover.headers.get('cache-control')]).toEqual([200, 'private, no-store']);
    expect(playback.contents.size).toBe(fileCount);
    expect(await (await call('show')).json()).toEqual({ status: 'ready' });
    expect(await open(links.hlsUrl)).toBe(200);
  });

  it('holds while the encoder is still at it', async () => {
    const { finish, consume, call, transcode, status, request } = fixture();
    await finish();
    const encode = transcode.getMockImplementation()!;
    transcode.mockImplementationOnce(async (...job) => {
      expect(await (await call('hide')).json()).toEqual({ status: 'processing' });
      return encode(...job);
    });
    await consume();
    const { status: now, generation } = await status();
    expect(now).toBe('ready');
    const { hlsUrl } = signPlayback({ id, generation, width: 720, height: 1280, hiddenAt: null });
    expect((await request(hlsUrl)).status).toBe(404);
    await call('show');
    expect((await request(hlsUrl)).status).toBe(200);
  });

  it('a deleted video plays for nobody, and an unknown one stays unknown', async () => {
    const { call, sign, open, playback, storage } = await finished();
    const files = [...playback.contents];
    const links = [sign().hlsUrl, sign({ hiddenAt: new Date() }).hlsUrl];
    await call('delete');
    // As if R2 had not removed them yet.
    for (const [key, content] of files) {
      playback.contents.set(key, content);
    }
    expect(await Promise.all(links.map(open))).toEqual([404, 404]);
    expect(await (await call('show')).json()).toEqual({ status: 'deleted' });
    expect(await Promise.all(links.map(open))).toEqual([404, 404]);
    const fresh = fixture();
    expect(await (await fresh.call('hide')).json()).toEqual({ status: 'missing' });
    expect(fresh.storage.state).toBeUndefined();
    expect(storage.state).toMatchObject({ status: 'deleted' });
  });
});
