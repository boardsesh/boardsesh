import { describe, expect, it } from 'vitest';
import de from '@boardsesh/i18n/locales/de/playlists.json';
import en from '@boardsesh/i18n/locales/en-US/playlists.json';
import es from '@boardsesh/i18n/locales/es/playlists.json';
import fr from '@boardsesh/i18n/locales/fr/playlists.json';
import it_ from '@boardsesh/i18n/locales/it/playlists.json';
import zh from '@boardsesh/i18n/locales/zh-CN/playlists.json';
import { SMART_PLAYLISTS, smartPlaylistByType } from '../smart-playlists';

const CATALOGS: Record<string, unknown> = { de, en, es, fr, it: it_, zh };

const textAt = (catalog: unknown, key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog);

describe('smartPlaylistByType', () => {
  it('opens a link to the old liked list on Climb later, never on the list called Liked Climbs now (#6002)', () => {
    expect(smartPlaylistByType('LIKED_CLIMBS')).toBe(smartPlaylistByType('CLIMB_LATER'));
    expect(smartPlaylistByType('LIKED_CLIMBS')?.type).toBe('CLIMB_LATER');
    const likedClimbs = SMART_PLAYLISTS.filter((preset) => textAt(en, preset.titleI18nKey) === 'Liked Climbs');
    expect(likedClimbs.map((preset) => preset.type)).toEqual(['FIVE_STARS']);
  });

  it('knows every list it offers, and no other', () => {
    for (const preset of SMART_PLAYLISTS) {
      expect(smartPlaylistByType(preset.type)).toBe(preset);
    }
    expect(SMART_PLAYLISTS.map((preset) => preset.type)).not.toContain('LIKED_CLIMBS');
    expect(smartPlaylistByType('NO_SUCH_LIST')).toBeNull();
  });
});

describe('the names of the smart lists', () => {
  it.each(Object.entries(CATALOGS))('are all different in %s', (_locale, catalog) => {
    const titles = SMART_PLAYLISTS.map((preset) => textAt(catalog, preset.titleI18nKey));
    expect(titles.every((title) => typeof title === 'string')).toBe(true);
    expect(new Set(titles).size).toBe(SMART_PLAYLISTS.length);
  });
});
