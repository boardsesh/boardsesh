import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));

const { gymLinkPageHref, gymSubpageWebUrl } = await import('../gym-link-route');

const GYM_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('gymLinkPageHref', () => {
  it("opens the app's gym page on the root stack for a slug", () => {
    expect(gymLinkPageHref({ gym: 'toolbox' })).toEqual({ pathname: '/gyms/[gym]', params: { gym: 'toolbox' } });
  });

  it('takes a uuid as well, which the gym page also reads', () => {
    expect(gymLinkPageHref({ gym: GYM_UUID })?.params.gym).toBe(GYM_UUID);
  });

  it("carries a poster scan's pair, in its canonical spelling", () => {
    expect(gymLinkPageHref({ gym: 'toolbox', src: 'qr', medium: 'poster' })).toEqual({
      pathname: '/gyms/[gym]',
      params: { gym: 'toolbox', src: 'qr', medium: 'poster' },
    });
  });

  it.each([
    ['a repeated medium', { src: 'qr', medium: ['poster', 'kiosk'] }],
    ['another src', { src: 'email', medium: 'poster' }],
    ['the desktop medium', { src: 'qr', medium: 'desktop' }],
  ])('drops a pair that is not a scan: %s', (_label, query) => {
    expect(gymLinkPageHref({ gym: 'toolbox', ...query })?.params).toEqual({ gym: 'toolbox' });
  });

  it('passes no other param through', () => {
    const params = { gym: 'toolbox', claim: 'denied', returnTo: '/(tabs)/you', next: 'https://evil.example' };
    expect(gymLinkPageHref(params)?.params).toEqual({ gym: 'toolbox' });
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
  ])('names no gym with %s', (_label, gym) => {
    expect(gymLinkPageHref({ gym })).toBeNull();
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
