import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const stored = vi.hoisted(() => ({
  keys: new Set<string>(),
  configured: true,
  publicBaseUrl: 'https://media.example.test' as string | null,
  failDelete: false,
  steps: [] as string[],
}));

vi.mock('../../storage/s3', () => ({
  isS3Configured: () => stored.configured,
  getMediaPublicBaseUrl: () => stored.publicBaseUrl,
  listS3Objects: async (bucket: string, prefix: string) =>
    [...stored.keys].filter((key) => bucket === 'media' && key.startsWith(prefix)).map((key) => ({ key })),
  deleteFromS3: async (_bucket: string, key: string) => {
    if (stored.failDelete) {
      throw new Error('synthetic storage failure');
    }
    stored.keys.delete(key);
    stored.steps.push('delete');
  },
}));

const { accountAvatarKeys } = await import('../../storage/account-avatars');
const { removeAccountPicture } = await import('../account-picture-removal');

const USER_ID = '33333333-3333-4333-8333-333333333333';
const purge = vi.fn<typeof fetch>();

function purgedKeys(): string[] {
  return (JSON.parse(purge.mock.calls[0]?.[1]?.body as string) as { keys: string[] }).keys;
}

beforeEach(() => {
  stored.keys = new Set(accountAvatarKeys(USER_ID).filter((key) => key.includes('.jpg')));
  stored.configured = true;
  stored.publicBaseUrl = 'https://media.example.test';
  stored.failDelete = false;
  stored.steps = [];
  purge.mockReset();
  purge.mockImplementation(async () => {
    stored.steps.push('purge');
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', purge);
  vi.stubEnv('REVALIDATE_SECRET', 'test-secret');
  vi.stubEnv('BOARDSESH_WEB_URL', 'https://web.example.test');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('removeAccountPicture', () => {
  it('names the picture and its six smaller sizes for each of the four file types', () => {
    const keys = accountAvatarKeys(USER_ID);
    expect(new Set(keys).size).toBe(28);
    expect(keys).toContain(`avatars/${USER_ID}.jpg`);
    expect(keys).toContain(`avatars/${USER_ID}.jpg@64.jpg`);
    expect(keys).toContain(`avatars/${USER_ID}.webp@280.jpg`);
  });

  it('deletes every file of this account, sizes we no longer write included, and nothing else', async () => {
    const others = [`avatars/${USER_ID}0.jpg`, 'avatars/other.jpg', `gym-logos/${USER_ID}.jpg`];
    for (const key of [`avatars/${USER_ID}.jpg@512.jpg`, ...others]) {
      stored.keys.add(key);
    }

    await removeAccountPicture(USER_ID);

    expect([...stored.keys].sort()).toEqual([...others].sort());
    expect(purgedKeys()).toContain(`avatars/${USER_ID}.jpg@512.jpg`);
  });

  it('asks the website to clear every possible file, after the files are gone', async () => {
    await removeAccountPicture(USER_ID);

    expect(purge).toHaveBeenCalledOnce();
    const [url, options] = purge.mock.calls[0];
    expect(url).toBe('https://web.example.test/api/internal/purge-avatar');
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer test-secret' },
    });
    expect(purgedKeys().sort()).toEqual(accountAvatarKeys(USER_ID).sort());
    expect(stored.steps.at(-1)).toBe('purge');
    expect(stored.steps.filter((step) => step === 'purge')).toHaveLength(1);
  });

  it('still clears the edge when the files are already gone, as on a second try', async () => {
    stored.keys.clear();
    await removeAccountPicture(USER_ID);
    expect(purgedKeys()).toHaveLength(28);
  });

  it('fails when a file could not be deleted, and leaves the edge for the next try', async () => {
    stored.failDelete = true;
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow('synthetic storage failure');
    expect(purge).not.toHaveBeenCalled();
  });

  it.each([401, 404, 502])('fails when the purge answers %i', async (status) => {
    purge.mockResolvedValueOnce(new Response(null, { status }));
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow(`HTTP ${status}`);
  });

  it('skips the purge when the pictures have no public address of their own', async () => {
    stored.publicBaseUrl = null;
    await removeAccountPicture(USER_ID);
    expect(stored.keys.size).toBe(0);
    expect(purge).not.toHaveBeenCalled();
  });

  it.each([
    ['the media bucket', () => (stored.configured = false)],
    ['the purge secret', () => vi.stubEnv('REVALIDATE_SECRET', undefined)],
  ])('without %s it fails in production and has nothing to do in development', async (_missing, arrange) => {
    arrange();
    await expect(removeAccountPicture(USER_ID)).resolves.toBeUndefined();
    vi.stubEnv('NODE_ENV', 'production');
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow();
    expect(purge).not.toHaveBeenCalled();
  });
});
