import { describe, expect, it } from 'vitest';
import { SETTER_AVATARS_MAX_USERNAMES, setterAvatarRequestNames, setterAvatarUrls } from '../setter-avatars';

describe('setterAvatarRequestNames', () => {
  it('asks about each name once, sorted, so a reordered row is the same request', () => {
    expect(setterAvatarRequestNames(['sam', 'alex', 'sam', 'Zoe'])).toEqual(['Zoe', 'alex', 'sam']);
    expect(setterAvatarRequestNames(['alex', 'Zoe', 'sam'])).toEqual(setterAvatarRequestNames(['sam', 'alex', 'Zoe']));
  });

  it("keeps the row's first 24 names, the server's cap", () => {
    const row = Array.from({ length: 30 }, (_, index) => `setter${String(index).padStart(2, '0')}`).reverse();
    const requested = setterAvatarRequestNames(row);
    expect(requested).toHaveLength(SETTER_AVATARS_MAX_USERNAMES);
    // The first 24 the row shows, not the first 24 alphabetically.
    expect(requested).toEqual(row.slice(0, SETTER_AVATARS_MAX_USERNAMES).sort());
    expect(requested).not.toContain('setter00');
  });

  it('asks about nothing for an empty row', () => {
    expect(setterAvatarRequestNames([])).toEqual([]);
  });
});

describe('setterAvatarUrls', () => {
  it('joins each photo onto its setter name, matching case exactly', () => {
    const urls = setterAvatarUrls([
      { setterUsername: 'kilterjackie', avatarUrl: 'https://cdn.example/jackie.jpg' },
      { setterUsername: 'JWilder', avatarUrl: 'https://cdn.example/wilder.jpg' },
    ]);
    expect(urls.get('kilterjackie')).toBe('https://cdn.example/jackie.jpg');
    expect(urls.get('JWilder')).toBe('https://cdn.example/wilder.jpg');
    expect(urls.get('jwilder')).toBeUndefined();
  });

  it('leaves a name the answer left out without a photo, so it keeps its monogram', () => {
    const urls = setterAvatarUrls([{ setterUsername: 'kilterjackie', avatarUrl: 'https://cdn.example/jackie.jpg' }]);
    expect(urls.has('briancarlson')).toBe(false);
    expect(urls.size).toBe(1);
  });

  it('skips an entry whose photo was blanked, as a pseudonymised recording has it', () => {
    const urls = setterAvatarUrls([
      { setterUsername: 'kilterjackie', avatarUrl: null },
      { setterUsername: 'tonykk', avatarUrl: '' },
    ]);
    expect(urls.size).toBe(0);
  });

  it('is empty before an answer arrives, offline, or after an error', () => {
    expect(setterAvatarUrls(undefined).size).toBe(0);
  });
});
