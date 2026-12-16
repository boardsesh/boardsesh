import { GetObjectCommand, type PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { publishedReel, publishReel, refreshInstagramToken } from '../lib/marketing-video/instagram';

const postKey = 'instagram/1781/posts/year-recap.json';
const permalink = 'https://www.instagram.com/reel/XyZ_-12/';
const graph = 'https://graph.instagram.com/v27.0';
const fetchMock = vi.fn<(url: URL, init: RequestInit & { body?: string }) => Promise<Response>>();
const ready = { status_code: 'FINISHED' };
const missing = new Error('untrusted-network-error');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('INSTAGRAM_USER_ID', '1781');
  vi.stubEnv('INSTAGRAM_ACCESS_TOKEN', 'initial-token');
  vi.stubGlobal('fetch', fetchMock.mockReset().mockRejectedValue(missing));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function respond(...payloads: unknown[]) {
  for (const payload of payloads) {
    if (payload instanceof Error) {
      fetchMock.mockRejectedValueOnce(payload);
    } else {
      fetchMock.mockResolvedValueOnce(payload instanceof Response ? payload : Response.json(payload));
    }
  }
}

function fixture() {
  const objects = new Map<string, { etag: string; body: string }>();
  let version = 0;
  const send = vi.fn(async (operation: GetObjectCommand | PutObjectCommand) => {
    const key = operation.input.Key!;
    const saved = objects.get(key);
    if (operation instanceof GetObjectCommand) {
      if (!saved) {
        throw Object.assign(new Error(), { name: 'NoSuchKey' });
      }
      return { ETag: saved.etag, Body: { transformToString: async () => saved.body } };
    }
    const { IfMatch, IfNoneMatch, Body } = operation.input;
    if (saved ? IfMatch !== saved.etag : IfNoneMatch !== '*') {
      throw new Error('PreconditionFailed');
    }
    const etag = `"version-${++version}"`;
    if (typeof Body !== 'string') {
      throw new Error('Expected text state');
    }
    objects.set(key, { etag, body: Body });
    return { ETag: etag };
  });
  const reel = {
    client: { send } as unknown as S3Client,
    bucket: 'private-post-state',
    postId: 'year-recap',
    sha256: '0'.repeat(64),
    caption: 'Your most climbed board 🧗',
    shareToFeed: false,
    videoUrl: 'https://videos.boardsesh.com/year-recap/approved.mp4',
  };
  return { reel, objects, send };
}

function publishCount() {
  return fetchMock.mock.calls.filter(([url]) => url.pathname.endsWith('/media_publish')).length;
}

describe('Instagram Reel publication', () => {
  it('publishes the archived cut once, stores the link and skips edits with the same post ID', async () => {
    const { reel, objects } = fixture();
    expect(await publishedReel(reel)).toBeUndefined();
    respond({ id: '100' }, { status_code: 'IN_PROGRESS' }, ready, { id: '101' }, { permalink });
    const pending = publishReel(reel);
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ alreadyPublished: false, permalink });
    expect(fetchMock.mock.calls.map(([url]) => url.href)).toEqual([
      `${graph}/1781/media`,
      `${graph}/100?fields=status_code`,
      `${graph}/100?fields=status_code`,
      `${graph}/1781/media_publish`,
      `${graph}/101?fields=permalink`,
    ]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer initial-token' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      caption: reel.caption,
      media_type: 'REELS',
      share_to_feed: false,
      video_url: reel.videoUrl,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toEqual({ creation_id: '100' });
    expect(JSON.parse(objects.get(postKey)!.body)).toMatchObject({
      mediaId: '101',
      containerId: '100',
      sha256: reel.sha256,
      status: 'published',
      permalink,
    });
    vi.stubEnv('INSTAGRAM_ACCESS_TOKEN', undefined);
    expect(await publishedReel(reel)).toEqual({ alreadyPublished: true, permalink });
    expect(await publishReel({ ...reel, sha256: '1'.repeat(64) })).toEqual({ alreadyPublished: true, permalink });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('allows only the worker that won the R2 conditional write to publish', async () => {
    const { reel } = fixture();
    respond({ id: '100' }, { id: '102' }, ready, ready, { id: '101' }, { permalink });
    const results = await Promise.allSettled([publishReel(reel), publishReel(reel)]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(publishCount()).toBe(1);
  });

  it('retains a partial success and retries only the link lookup on rerun', async () => {
    const { reel } = fixture();
    respond({ id: '100' }, ready, { id: '101', config_issue: 'CAPTION_NOT_ATTACHED' }, { permalink: 'https://other' });
    expect(await publishReel(reel)).toEqual({ alreadyPublished: false, captionMissing: true });
    respond({ permalink });
    expect(await publishReel(reel)).toEqual({ alreadyPublished: true, permalink, captionMissing: true });
    expect(publishCount()).toBe(1);
  });

  it('checks a lost response and treats PUBLISHED as success even without a public link', async () => {
    const { reel } = fixture();
    respond({ id: '100' }, ready, missing, { status_code: 'PUBLISHED' });
    expect(await publishReel(reel)).toEqual({ alreadyPublished: false });
    expect(await publishReel(reel)).toEqual({ alreadyPublished: true });
    expect(publishCount()).toBe(1);
  });

  it('keeps the pending receipt after a timeout and reconciles before any further post', async () => {
    const { reel, objects } = fixture();
    respond({ id: '100' }, ready, missing, ready, ready, ready, ready, ready);
    const pending = expect(publishReel(reel)).rejects.toThrow('publication uncertain');
    await vi.runAllTimersAsync();
    await pending;
    expect(JSON.parse(objects.get(postKey)!.body)).toMatchObject({ containerId: '100', status: 'pending' });
    await expect(publishedReel(reel)).rejects.toThrow('reconciliation');
    expect(fetchMock).toHaveBeenCalledTimes(8);
    respond({ status_code: 'PUBLISHED' });
    expect(await publishReel(reel)).toEqual({ alreadyPublished: true });
    expect(publishCount()).toBe(1);
  });

  it('retries a lost publish request only after confirmed failure', async () => {
    const { reel } = fixture();
    respond(
      { id: '100' },
      ready,
      missing,
      { status_code: 'ERROR' },
      { id: '102' },
      ready,
      { id: '103' },
      { permalink },
    );
    const pending = publishReel(reel);
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ alreadyPublished: false, permalink });
    expect(publishCount()).toBe(2);
  });

  it('stops after three retries on temporary failures without leaking responses', async () => {
    const { reel } = fixture();
    respond(Response.json({ error: { message: 'private' } }, { status: 503 }), missing, missing, missing);
    const pending = expect(publishReel(reel)).rejects.toThrow(/^Instagram did not respond\.$/);
    await vi.runAllTimersAsync();
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(publishCount()).toBe(0);
  });

  it('stops on expired credentials and does not echo private Graph errors', async () => {
    const { reel } = fixture();
    respond(Response.json({ error: { message: 'private', code: 190 } }, { status: 400 }));
    await expect(publishReel(reel)).rejects.toThrow(
      /^Instagram access expired or was revoked. Replace INSTAGRAM_ACCESS_TOKEN\.$/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not treat malformed state or storage errors as a new post', async () => {
    const { reel, objects, send } = fixture();
    objects.set(postKey, { etag: 'original', body: 'private' });
    await expect(publishReel(reel)).rejects.toThrow('Invalid Instagram publishing record');
    send.mockRejectedValueOnce(missing);
    await expect(publishReel(reel)).rejects.toThrow('Cannot read private Instagram state');
    await expect(publishReel({ ...reel, postId: '../other' })).rejects.toThrow('Invalid Instagram post ID');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Instagram credential refresh', () => {
  const renewal = { access_token: 'renewed-token', expires_in: 5184000 };

  it('seals the new token, uses it for publishing and supports bootstrap rotation', async () => {
    const { reel, objects } = fixture();
    respond(renewal, { id: '100' }, ready, { id: '101' }, { permalink }, renewal, renewal);
    await refreshInstagramToken(reel);
    const firstUrl = fetchMock.mock.calls[0][0];
    expect(firstUrl.origin + firstUrl.pathname).toBe('https://graph.instagram.com/refresh_access_token');
    expect(firstUrl.searchParams.get('grant_type')).toBe('ig_refresh_token');
    expect(firstUrl.searchParams.get('access_token')).toBe('initial-token');
    expect(JSON.stringify([...objects])).not.toContain('initial-token');
    expect(JSON.stringify([...objects])).not.toContain('renewed-token');
    await publishReel(reel);
    expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer renewed-token' });
    await refreshInstagramToken(reel);
    expect(fetchMock.mock.calls[5][0].searchParams.get('access_token')).toBe('renewed-token');
    vi.stubEnv('INSTAGRAM_ACCESS_TOKEN', 'rotated');
    await refreshInstagramToken(reel);
    expect(fetchMock.mock.calls[6][0].searchParams.get('access_token')).toBe('rotated');
    expect(await publishedReel(reel)).toMatchObject({ alreadyPublished: true });
  });

  it('preserves a single token version when refresh jobs race and rejects corrupted ciphertext', async () => {
    const { reel, objects } = fixture();
    respond(renewal, renewal);
    const results = await Promise.allSettled([refreshInstagramToken(reel), refreshInstagramToken(reel)]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(objects.size).toBe(1);
    const [saved] = objects.values();
    saved.body = 'invalid ciphertext';
    await expect(refreshInstagramToken(reel)).rejects.toThrow('Cannot open the saved Instagram token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
