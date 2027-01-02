import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));

const { GYM_PAGE_SHADOWED_SEGMENTS, gymLinkTarget, gymSubpageWebUrl, isGymLinkPath, parseGymLinkPath } =
  await import('../gym-link-route');

const GYM_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('gymLinkTarget', () => {
  it("opens the app's gym page on the root stack for a slug", () => {
    expect(gymLinkTarget({ gym: 'toolbox' })).toEqual({
      kind: 'page',
      href: { pathname: '/gyms/[gym]', params: { gym: 'toolbox' } },
    });
  });

  it('takes a uuid as well, which the gym page also reads', () => {
    expect(gymLinkTarget({ gym: GYM_UUID })).toMatchObject({ kind: 'page', href: { params: { gym: GYM_UUID } } });
  });

  // The page counts `scannedFrom` only; `src`/`medium` there are www's own hand-off.
  it('hands a poster scan to the page as scannedFrom', () => {
    expect(gymLinkTarget({ gym: 'toolbox', src: 'qr', medium: 'poster' })).toEqual({
      kind: 'page',
      href: { pathname: '/gyms/[gym]', params: { gym: 'toolbox', scannedFrom: 'poster' } },
    });
  });

  it.each([
    ['a repeated medium', { src: 'qr', medium: ['poster', 'kiosk'] }],
    ['another src', { src: 'email', medium: 'poster' }],
    ['the desktop medium', { src: 'qr', medium: 'desktop' }],
  ])('drops a pair that is not a scan: %s', (_label, query) => {
    const target = gymLinkTarget({ gym: 'toolbox', ...query });
    expect(target.kind === 'page' ? target.href.params : null).toEqual({ gym: 'toolbox' });
  });

  it('passes no other param through', () => {
    const target = gymLinkTarget({ gym: 'toolbox', claim: 'denied', returnTo: '/(tabs)/you', next: 'https://x.y' });
    expect(target.kind === 'page' ? target.href.params : null).toEqual({ gym: 'toolbox' });
  });

  it.each([
    ['nothing', undefined],
    ['an empty segment', ''],
    ['a dot segment', '..'],
    ['a repeated segment', ['a', 'b']],
    ['a slash', 'a/b'],
    ['routing syntax', '(tabs)'],
    ['whitespace', 'tool box'],
    ['an absurd length', 'a'.repeat(201)],
  ])('goes Home with %s', (_label, gym) => {
    expect(gymLinkTarget({ gym })).toEqual({ kind: 'home' });
  });

  // The router re-matches `/gyms/{slug}` as a string, so `/gyms/mine` is the static screen.
  it.each([...GYM_PAGE_SHADOWED_SEGMENTS])('opens the www gym page for a slug spelled %s', (gym) => {
    expect(gymLinkTarget({ gym, claim: 'denied' })).toEqual({
      kind: 'web',
      url: `https://www.boardsesh.com/gym/${gym}`,
    });
  });

  // The app never loads that gym, so www has to count the scan.
  it("keeps a scan's pair on the www page for a shadowed slug", () => {
    expect(gymLinkTarget({ gym: 'mine', medium: 'kiosk', src: 'qr', returnTo: '/x' })).toEqual({
      kind: 'web',
      url: 'https://www.boardsesh.com/gym/mine?src=qr&medium=kiosk',
    });
  });

  it.each([
    ['src alone', { src: 'qr' }],
    ['an unknown medium', { src: 'qr', medium: 'flyer' }],
    ['the desktop medium', { src: 'qr', medium: 'desktop' }],
    ['a repeated medium', { src: 'qr', medium: ['poster', 'kiosk'] }],
    ['a repeated src', { src: ['qr', 'qr'], medium: 'poster' }],
  ])('keeps nothing on the www page for a shadowed slug with %s', (_label, query) => {
    expect(gymLinkTarget({ gym: 'edit', ...query })).toEqual({
      kind: 'web',
      url: 'https://www.boardsesh.com/gym/edit',
    });
  });

  it('knows every static screen beside the gym page', () => {
    const gymsDirectory = fileURLToPath(new URL('../../../../app/gyms/', import.meta.url));
    const statics = readdirSync(gymsDirectory, { withFileTypes: true })
      .map((entry) => (entry.isDirectory() ? entry.name : entry.name.replace(/\.tsx?$/, '')))
      .filter((name) => name !== '__tests__' && !name.startsWith('[') && !name.startsWith('_'));
    expect(statics.length).toBeGreaterThan(0);
    for (const name of statics) {
      expect(GYM_PAGE_SHADOWED_SEGMENTS.has(name), `app/gyms/${name} shadows a gym slug`).toBe(true);
    }
  });
});

describe('gymSubpageWebUrl', () => {
  it('sends the print sheet back to www', () => {
    expect(gymSubpageWebUrl({ gym: 'toolbox', rest: ['poster'] })).toBe('https://www.boardsesh.com/gym/toolbox/poster');
  });

  it('sends the staff console back to www, with its tab', () => {
    expect(gymSubpageWebUrl({ gym: 'toolbox', rest: ['manage'] })).toBe('https://www.boardsesh.com/gym/toolbox/manage');
    expect(gymSubpageWebUrl({ gym: GYM_UUID, rest: ['manage'], tab: 'boards' })).toBe(
      `https://www.boardsesh.com/gym/${GYM_UUID}/manage?tab=boards`,
    );
  });

  it('keeps only a tab in its known shape, and only on the console', () => {
    expect(gymSubpageWebUrl({ gym: 'toolbox', rest: ['manage'], tab: 'x" onload' })).toBe(
      'https://www.boardsesh.com/gym/toolbox/manage',
    );
    expect(gymSubpageWebUrl({ gym: 'toolbox', rest: ['poster'], tab: 'boards', src: 'qr' })).toBe(
      'https://www.boardsesh.com/gym/toolbox/poster',
    );
  });

  it('re-encodes the segments and drops dot segments', () => {
    expect(gymSubpageWebUrl({ gym: 'toolbox', rest: ['..', 'a b', '', 'c?d'] })).toBe(
      'https://www.boardsesh.com/gym/toolbox/a%20b/c%3Fd',
    );
  });

  it('falls back to the gym directory when the gym segment names nothing', () => {
    expect(gymSubpageWebUrl({ gym: '..', rest: ['manage'] })).toBe('https://www.boardsesh.com/gyms');
  });
});

describe('parseGymLinkPath (kept through sign-in)', () => {
  it.each([
    ['https://www.boardsesh.com/gym/toolbox', '/gym/toolbox'],
    ['https://boardsesh.com/gym/toolbox/', '/gym/toolbox'],
    ['https://www.boardsesh.com/es/gym/toolbox', '/gym/toolbox'],
    ['com.boardsesh.app://gym/toolbox', '/gym/toolbox'],
    [`https://www.boardsesh.com/gym/${GYM_UUID}`, `/gym/${GYM_UUID}`],
    [`com.boardsesh.app://gyms/${GYM_UUID}`, `/gyms/${GYM_UUID}`],
    [`com.boardsesh.app://gyms/${GYM_UUID.toUpperCase()}`, `/gyms/${GYM_UUID}`],
    [`https://www.boardsesh.com/gyms/${GYM_UUID}`, `/gyms/${GYM_UUID}`],
  ])('keeps %s as %s', (url, path) => {
    expect(parseGymLinkPath(url)).toBe(path);
  });

  it("keeps a poster scan's pair in its canonical spelling, and nothing else", () => {
    expect(parseGymLinkPath('https://www.boardsesh.com/gym/toolbox?medium=poster&utm_source=x&src=qr')).toBe(
      '/gym/toolbox?src=qr&medium=poster',
    );
    expect(parseGymLinkPath('https://www.boardsesh.com/gym/toolbox?src=qr&medium=poster&medium=kiosk')).toBe(
      '/gym/toolbox',
    );
    expect(parseGymLinkPath('https://www.boardsesh.com/gym/toolbox?next=https://evil.example')).toBe('/gym/toolbox');
  });

  // www's "Open in Boardsesh" (#9488) builds this; the pair stays for the page to ignore.
  it("keeps the app link's scan pair in its canonical spelling", () => {
    expect(parseGymLinkPath(`com.boardsesh.app://gyms/${GYM_UUID}?medium=kiosk&src=qr`)).toBe(
      `/gyms/${GYM_UUID}?src=qr&medium=kiosk`,
    );
    expect(parseGymLinkPath(`com.boardsesh.app://gyms/${GYM_UUID}?src=qr&medium=desktop`)).toBe(`/gyms/${GYM_UUID}`);
  });

  it.each([
    ['a deeper page', 'https://www.boardsesh.com/gym/toolbox/poster'],
    ['the staff console', 'https://www.boardsesh.com/gym/toolbox/manage?tab=boards'],
    ['a static screen', 'https://www.boardsesh.com/gym/mine'],
    ['the bare prefix', 'https://www.boardsesh.com/gym'],
    ['a slug under /gyms', 'https://www.boardsesh.com/gyms/toolbox'],
    ['the app link with a slug', 'com.boardsesh.app://gyms/toolbox'],
    ['my gyms', 'com.boardsesh.app://gyms/mine'],
    ['the new-gym form', 'com.boardsesh.app://gyms/edit'],
    ['gym picks', 'com.boardsesh.app://gyms/picks'],
    ['the notice composer', 'com.boardsesh.app://gyms/notice'],
    ['the gym’s beacons', 'com.boardsesh.app://gyms/beacons'],
    ['gym analytics', 'com.boardsesh.app://gyms/analytics'],
    ['a comp', 'com.boardsesh.app://gyms/comps/abc'],
    ['a page under a gym', `com.boardsesh.app://gyms/${GYM_UUID}/edit`],
    ['the gym directory', 'com.boardsesh.app://gyms'],
    ['a near-uuid', `com.boardsesh.app://gyms/${GYM_UUID}0`],
    ['another host', 'https://evil.example/gym/toolbox'],
    ['a malformed escape', 'https://www.boardsesh.com/gym/%E0%A4%A'],
    ['an encoded slash', 'https://www.boardsesh.com/gym/a%2Fb'],
    ['nothing', null],
  ])('keeps nothing for %s', (_label, url) => {
    expect(parseGymLinkPath(url)).toBeNull();
  });

  it('accepts what it wrote, and only that', () => {
    expect(isGymLinkPath('/gym/toolbox')).toBe(true);
    expect(isGymLinkPath('/gym/toolbox?src=qr&medium=poster')).toBe(true);
    expect(isGymLinkPath('/gym/toolbox?medium=poster&src=qr')).toBe(false);
    expect(isGymLinkPath('/gym/toolbox/manage')).toBe(false);
    expect(isGymLinkPath(`/gyms/${GYM_UUID}`)).toBe(true);
    expect(isGymLinkPath(`/gyms/${GYM_UUID}?src=qr&medium=poster`)).toBe(true);
    expect(isGymLinkPath(`/gyms/${GYM_UUID.toUpperCase()}`)).toBe(false);
    expect(isGymLinkPath('/gyms/mine')).toBe(false);
    expect(isGymLinkPath('//evil.example/gym/x')).toBe(false);
    expect(isGymLinkPath(null)).toBe(false);
  });
});
