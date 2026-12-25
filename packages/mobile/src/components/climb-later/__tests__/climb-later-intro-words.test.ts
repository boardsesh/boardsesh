import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';

const catalog = (locale: string, namespace: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../../../shared/i18n/locales/${locale}/${namespace}.json`, import.meta.url), 'utf8'),
  );

// The introduction points at two lists by name. If a list is renamed in one language and
// not here, it sends the climber to a list that isn't there.
describe.each([...SUPPORTED_LOCALES])('the introduction in %s', (locale) => {
  const { climbLater } = catalog(locale, 'common');
  const smartLists: Record<string, { title: string }> = catalog(locale, 'playlists').library.smart;

  it('calls the five-star list what Playlists calls it', () => {
    const titles = Object.values(smartLists).flatMap((list) => list.title ?? []);
    expect(titles.filter((title) => climbLater.intro.likedClimbs.includes(title))).toHaveLength(1);
  });

  it('calls Climb later what the rest of the app calls it', () => {
    expect(climbLater.intro.title.toLowerCase()).toContain(climbLater.title.toLowerCase());
    expect(climbLater.intro.bookmarkNoFavorites.toLowerCase()).toContain(climbLater.title.toLowerCase());
  });
});
