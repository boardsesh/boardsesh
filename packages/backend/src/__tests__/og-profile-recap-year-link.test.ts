import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';

// The real limiter's in-memory bucket does not reset between tests (see the
// note in the cnc-packs mutation tests), so it is stubbed out here.
vi.mock('../graphql/resolvers/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/resolvers/shared/helpers')>()),
  applyRateLimit: vi.fn(async () => {}),
}));

import { profileRecapShareMutations } from '../graphql/resolvers/ticks/profile-summary/share-link';
import {
  createProfileRecapLink,
  verifyProfileRecapLink,
  type ProfileRecapLinkParams,
} from '../services/og-family/profile-recap-link';
import { parseProfileRecapRequest } from '../services/og-family/profile-recap-request';

const NOW = Date.parse('2026-12-14T09:00:00Z');
const USER = 'recap-year-link-owner';
const YEAR: ProfileRecapLinkParams = { userId: USER, year: 2026, timeZone: 'Australia/Sydney', boardType: 'kilter' };
const MONTH: ProfileRecapLinkParams = {
  userId: USER,
  month: '2026-12',
  timeZone: 'Australia/Sydney',
  boardType: 'kilter',
};

function minted(params: ProfileRecapLinkParams) {
  const link = createProfileRecapLink(params, NOW);
  if (!link) {
    throw new Error('expected a link');
  }
  const url = new URL(link.url);
  return { url, exp: url.searchParams.get('exp')!, sig: url.searchParams.get('sig')! };
}

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'recap-year-link-test-secret');
  vi.stubEnv('BACKEND_PUBLIC_URL', 'https://ws.example.test/');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('year recap share link', () => {
  it('opens the card URL for a year, carrying exactly the signed values', () => {
    const { url, exp, sig } = minted(YEAR);

    expect(`${url.origin}${url.pathname}`).toBe('https://ws.example.test/og/profile-recap');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      userId: USER,
      year: '2026',
      timeZone: 'Australia/Sydney',
      boardType: 'kilter',
      exp,
      sig,
    });
    expect(verifyProfileRecapLink(YEAR, exp, sig, NOW)).toBe(true);
  });

  it.each([
    ['another climber', { userId: 'recap-year-link-someone-else' }],
    ['another year', { year: 2025 }],
    ['another zone', { timeZone: 'America/Los_Angeles' }],
    ['every board instead of one', { boardType: null }],
  ] as const)('refuses the signature for %s', (_label, change) => {
    const { exp, sig } = minted(YEAR);
    expect(verifyProfileRecapLink({ ...YEAR, ...change }, exp, sig, NOW)).toBe(false);
  });

  it('never lets a month’s signature open a year, or a year’s open a month', () => {
    const month = minted(MONTH);
    const year = minted(YEAR);

    expect(verifyProfileRecapLink(YEAR, month.exp, month.sig, NOW)).toBe(false);
    expect(verifyProfileRecapLink(MONTH, year.exp, year.sig, NOW)).toBe(false);
    // Not even December's month signature on its own year.
    expect(verifyProfileRecapLink({ ...YEAR, year: 2026 }, month.exp, month.sig, NOW)).toBe(false);
  });
});

describe('the card route reading a year', () => {
  const query = (entries: Record<string, string>) => new URLSearchParams(entries);
  const read = (entries: Record<string, string>) => parseProfileRecapRequest(USER, query(entries), NOW);

  it('reads an unsigned year in the canonical spelling of its zone', () => {
    expect(read({ year: '2025', timeZone: 'australia/sydney' })).toEqual({
      userId: USER,
      year: 2025,
      timeZone: 'Australia/Sydney',
      boardType: null,
      signedByOwner: false,
    });
  });

  it('reads a signed year as the owner’s link', () => {
    const { url } = minted(YEAR);
    expect(parseProfileRecapRequest(USER, url.searchParams, NOW)).toMatchObject({
      year: 2026,
      boardType: 'kilter',
      signedByOwner: true,
    });
  });

  it('refuses a signed month link with its month swapped for the year', () => {
    const { url } = minted(MONTH);
    const swapped = new URLSearchParams(url.searchParams);
    swapped.delete('month');
    swapped.set('year', '2026');
    expect(parseProfileRecapRequest(USER, swapped, NOW)).toBeNull();
  });

  it('refuses a signed year link with its year swapped for a month', () => {
    const { url } = minted(YEAR);
    const swapped = new URLSearchParams(url.searchParams);
    swapped.delete('year');
    swapped.set('month', '2026-12');
    expect(parseProfileRecapRequest(USER, swapped, NOW)).toBeNull();
  });

  it('refuses a link with both a month and a year, or with neither', () => {
    const { url } = minted(YEAR);
    const both = new URLSearchParams(url.searchParams);
    both.set('month', '2026-12');

    expect(parseProfileRecapRequest(USER, both, NOW)).toBeNull();
    expect(read({ year: '2026', month: '2026-12' })).toBeNull();
    expect(read({ timeZone: 'UTC' })).toBeNull();
  });

  it.each([['2027'], ['1999'], ['026'], ['+2026'], ['2026.0'], [' 2026'], ['twenty']])('refuses year %s', (year) => {
    expect(read({ year, timeZone: 'UTC' })).toBeNull();
  });

  it('refuses a span written in the other parameter, and an empty one beside a real one', () => {
    expect(read({ month: '2026', timeZone: 'UTC' })).toBeNull();
    expect(read({ year: '2026-12', timeZone: 'UTC' })).toBeNull();
    expect(read({ year: '', timeZone: 'UTC' })).toBeNull();
    expect(read({ month: '', timeZone: 'UTC' })).toBeNull();

    // An empty parameter is still a second span: the owner's signed link does not survive one.
    const year = new URLSearchParams(minted(YEAR).url.searchParams);
    year.set('month', '');
    expect(parseProfileRecapRequest(USER, year, NOW)).toBeNull();
    const month = new URLSearchParams(minted(MONTH).url.searchParams);
    month.set('year', '');
    expect(parseProfileRecapRequest(USER, month, NOW)).toBeNull();
  });

  it('opens next year only once it has started in the link’s zone', () => {
    // 31 December 14:00 UTC is already 1 January in Sydney, still New Year's Eve in Los Angeles.
    const newYearInSydney = Date.parse('2026-12-31T14:00:00Z');
    const nextYear = (timeZone: string) =>
      parseProfileRecapRequest(USER, query({ year: '2027', timeZone }), newYearInSydney);

    expect(nextYear('Australia/Sydney')).toMatchObject({ year: 2027 });
    expect(nextYear('America/Los_Angeles')).toBeNull();
  });

  it('refuses half a signature', () => {
    const { exp, sig } = minted(YEAR);
    expect(read({ year: '2026', timeZone: 'Australia/Sydney', boardType: 'kilter', exp })).toBeNull();
    expect(read({ year: '2026', timeZone: 'Australia/Sydney', boardType: 'kilter', sig })).toBeNull();
  });
});

describe('createProfileRecapShareLink for a year', () => {
  const ownerContext = { connectionId: 'recap-year-link', isAuthenticated: true, userId: USER };
  const mint = (input: { month?: string | null; year?: number | null; timeZone?: string | null }) =>
    profileRecapShareMutations.createProfileRecapShareLink(
      undefined,
      { input },
      ownerContext as unknown as ConnectionContext,
    );

  it('signs a link to the caller’s own year card', async () => {
    const link = await mint({ year: 2026, timeZone: 'australia/sydney' });
    const url = new URL(link.url);

    expect(url.searchParams.get('year')).toBe('2026');
    expect(url.searchParams.has('month')).toBe(false);
    expect(url.searchParams.get('timeZone')).toBe('Australia/Sydney');
    const params = { userId: USER, year: 2026, timeZone: 'Australia/Sydney', boardType: null };
    expect(verifyProfileRecapLink(params, url.searchParams.get('exp')!, url.searchParams.get('sig')!)).toBe(true);
  });

  it('asks for exactly one of a month and a year', async () => {
    await expect(mint({ month: '2026-11', year: 2026 })).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    await expect(mint({ timeZone: 'UTC' })).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
  });

  it.each([[2099], [1999], [2026.5]])('refuses year %s', async (year) => {
    await expect(mint({ year })).rejects.toThrow();
  });
});
