import { describe, it, expect, vi } from 'vite-plus/test';
import { parsePreviewPath } from '../services/og-family/preview-path';
import { readSharePreview } from '../services/og-family/preview';
import { getPublicShareTarget } from '../services/public-share-target';

vi.mock('../services/public-share-target', () => ({ getPublicShareTarget: vi.fn() }));
vi.mock('../services/og-family/load-cards', () => ({}));
vi.mock('../services/og-family/load-place-cards', () => ({}));
vi.mock('../services/og-family/load-profile-recap', () => ({}));
vi.mock('../services/og-family/preview-climb', () => ({}));

describe('Only publicly listed smartlinks', () => {
  it.each([
    '/profile/play/recap/2025',
    '/join/private?invite=secret',
    '/session/daily:someone:2026-02-31',
    '/profile/a/recap/2026-09?tz=UTC&exp=12&sig=123',
    '/profile/a?invite=secret',
    '/b/gym?wall=x',
    '/setter/a%2Fb',
    '//boardsesh.com/profile/a',
    'https://www.boardsesh.com/playlists/p',
    '/login',
    '/settings',
    '/playlists/p?token=x',
  ])('rejects %s before any reads', (path) => {
    expect(parsePreviewPath(path)).toBeNull();
  });
  it('only rewrites a climb action, not a board slug or profile id', () => {
    expect(parsePreviewPath('/b/play/35/list')).toMatchObject({ kind: 'board', slug: 'play' });
    expect(parsePreviewPath('/profile/play/recap/2026-09')).toMatchObject({
      kind: 'profile-recap',
      request: { userId: 'play' },
    });
  });
  it.each([
    '/playlists/hidden',
    '/setter/Some%20Setter',
    '/profile/private',
    '/profile/private/recap/2026-09?tz=UTC',
    '/gym/unlisted',
    '/b/home',
    '/b/home/35/list',
    '/session/unlisted',
    '/b/home/35/view/9c148ce710184d489401fc7c17caee4c',
    '/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/9c148ce710184d489401fc7c17caee4c',
  ])('refuses %s without loading a card if the public listing check fails', async (path) => {
    const parsed = parsePreviewPath(path);
    expect(parsed).toBeTruthy();
    vi.mocked(getPublicShareTarget).mockResolvedValueOnce(null);
    expect(await readSharePreview(parsed!, path, true)).toBeNull();
  });
});
