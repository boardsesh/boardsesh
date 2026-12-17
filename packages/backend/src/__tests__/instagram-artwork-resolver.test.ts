import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { InstagramArtworkInput } from '@boardsesh/shared-schema/generated';
import { createInstagramArtwork } from '../graphql/resolvers/instagram-artwork';
import { applyRateLimit } from '../graphql/resolvers/shared/helpers';
import { loadArtworkModel } from '../services/instagram-artwork/load';
import { renderInstagramArtwork } from '../services/instagram-artwork/render';

vi.mock('../graphql/resolvers/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/resolvers/shared/helpers')>()),
  applyRateLimit: vi.fn(async () => {}),
}));
vi.mock('../services/instagram-artwork/load', () => ({ loadArtworkModel: vi.fn() }));
vi.mock('../services/instagram-artwork/render', () => ({ renderInstagramArtwork: vi.fn() }));

const settings = { style: 'visual', branded: false, gradeFormat: 'both' } as const;
const session = { ...settings, kind: 'session', id: 'finished', crew: true } as const;
const owner: ConnectionContext = { connectionId: 'mobile', isAuthenticated: true, userId: 'climber' };
const anonymous: ConnectionContext = { connectionId: 'guest', isAuthenticated: false, userId: 'stale' };
const subject = (input: InstagramArtworkInput, ctx = owner) => createInstagramArtwork(null, { input }, ctx);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadArtworkModel).mockResolvedValue(null);
  vi.mocked(renderInstagramArtwork).mockResolvedValue(Buffer.from('PNG'));
});

describe('Instagram export boundary', () => {
  it('rate limits and renders a private image only after resolving the current viewer', async () => {
    const model = {
      kind: 'session',
      sends: 9,
      flashes: 2,
      hardest: 'V7',
      bars: [],
      durationMinutes: 62,
      crew: { count: 2, avatarUrls: [null, null] },
    } as const;
    vi.mocked(loadArtworkModel).mockResolvedValueOnce(model);
    await expect(subject(session)).resolves.toEqual('data:image/png;base64,UE5H');
    expect(applyRateLimit).toHaveBeenCalledWith(owner, 30, 'createInstagramArtwork');
    expect(loadArtworkModel).toHaveBeenCalledWith(session, 'climber');
    expect(renderInstagramArtwork).toHaveBeenCalledWith(model, 'visual', false);
  });

  it('returns no image for an inaccessible resource and never trusts an anonymous user id', async () => {
    const profile = { ...settings, kind: 'profile', id: 'other' } as const;
    await expect(subject(profile, anonymous)).resolves.toBeNull();
    expect(loadArtworkModel).toHaveBeenCalledWith(profile, null);
    expect(renderInstagramArtwork).not.toHaveBeenCalled();
  });

  it('checks the selected climb before rendering a text-only sticker', async () => {
    const input = {
      ...settings,
      kind: 'climb',
      style: 'text',
      id: 'climb-1',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      angle: 40,
      mirrored: false,
    } as const;
    await expect(subject(input)).resolves.toBeNull();
    expect(loadArtworkModel).toHaveBeenCalledWith(input, 'climber');
    expect(renderInstagramArtwork).not.toHaveBeenCalled();
  });

  it.each<InstagramArtworkInput>([
    session,
    { ...settings, kind: 'month', period: '2026-12', timeZone: 'UTC' },
    { ...settings, kind: 'year', period: '2026', timeZone: 'UTC' },
  ])('requires login for $kind', async (input) => {
    await expect(subject(input, anonymous)).rejects.toThrow(/authentication/i);
    expect(loadArtworkModel).not.toHaveBeenCalled();
  });

  it.each<InstagramArtworkInput>([
    { ...settings, kind: 'month', period: '2026-07', timeZone: 'UTC', id: 'another-user' },
    { ...settings, kind: 'month', period: '2026-13', timeZone: 'UTC' },
    { ...settings, kind: 'year', period: '2026-07', timeZone: 'UTC' },
    { ...settings, kind: 'profile', id: 'id', crew: true },
    { ...settings, kind: 'session', id: 'id', style: 'beta' },
    { ...settings, kind: 'profile', id: 'id', style: 'text' },
    { ...settings, kind: 'playlist', id: 'id', gradeFormat: 'unknown' },
    { ...settings, kind: 'climb', id: 'id' },
    { ...session, id: 'daily:climber:2026-12-18' },
  ])('rejects malformed or mixed fields before reading $kind', async (input) => {
    await expect(subject(input)).rejects.toThrow();
    expect(loadArtworkModel).not.toHaveBeenCalled();
  });
});
