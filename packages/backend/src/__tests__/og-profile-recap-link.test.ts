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
  PROFILE_RECAP_LINK_TTL_SECONDS,
  createProfileRecapLink,
  isProfileRecapLinkConfigured,
  verifyProfileRecapLink,
  type ProfileRecapLinkParams,
} from '../services/og-family/profile-recap-link';

const NOW = Date.parse('2026-12-14T09:00:00Z');
const PARAMS: ProfileRecapLinkParams = {
  userId: 'recap-link-owner',
  month: '2026-12',
  timeZone: 'Australia/Sydney',
  boardType: 'kilter',
};

function minted(params: ProfileRecapLinkParams = PARAMS, now = NOW) {
  const link = createProfileRecapLink(params, now);
  if (!link) {
    throw new Error('expected a link');
  }
  const url = new URL(link.url);
  return { link, url, exp: url.searchParams.get('exp')!, sig: url.searchParams.get('sig')! };
}

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'recap-link-test-secret');
  vi.stubEnv('BACKEND_PUBLIC_URL', 'https://ws.example.test/');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('profile recap share link', () => {
  it('opens the card URL for a day, carrying exactly the signed values', () => {
    const { link, url, exp, sig } = minted();

    expect(`${url.origin}${url.pathname}`).toBe('https://ws.example.test/og/profile-recap');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      userId: PARAMS.userId,
      month: PARAMS.month,
      timeZone: PARAMS.timeZone,
      boardType: 'kilter',
      exp,
      sig,
    });
    expect(Number(exp)).toBe(NOW / 1000 + PROFILE_RECAP_LINK_TTL_SECONDS);
    expect(link.expiresAt.toISOString()).toBe('2026-12-15T09:00:00.000Z');
    expect(verifyProfileRecapLink(PARAMS, exp, sig, NOW)).toBe(true);
  });

  it('leaves boardType out of the URL when the link is for every board', () => {
    const everyBoard = { ...PARAMS, boardType: null };
    const { url, exp, sig } = minted(everyBoard);

    expect(url.searchParams.has('boardType')).toBe(false);
    expect(verifyProfileRecapLink(everyBoard, exp, sig, NOW)).toBe(true);
    expect(verifyProfileRecapLink(PARAMS, exp, sig, NOW)).toBe(false);
  });

  it.each([
    ['another climber', { userId: 'recap-link-someone-else' }],
    ['another month', { month: '2026-11' }],
    ['another zone', { timeZone: 'America/Los_Angeles' }],
    ['another spelling of the zone', { timeZone: 'australia/sydney' }],
    ['another board', { boardType: 'tension' }],
    ['every board instead of one', { boardType: null }],
  ] as const)('refuses the signature for %s', (_label, change) => {
    const { exp, sig } = minted();
    expect(verifyProfileRecapLink({ ...PARAMS, ...change }, exp, sig, NOW)).toBe(false);
  });

  it('refuses a moved expiry, an altered signature and malformed values', () => {
    const { exp, sig } = minted();
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;

    expect(verifyProfileRecapLink(PARAMS, String(Number(exp) + 60), sig, NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, exp, flipped, NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, `0${exp}`, sig, NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, `${exp}.0`, sig, NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, exp, `${sig}=`, NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, exp, sig.slice(1), NOW)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, '', '', NOW)).toBe(false);
  });

  it('stops working once the day is over', () => {
    const { exp, sig } = minted();
    const expiry = Number(exp) * 1000;

    expect(verifyProfileRecapLink(PARAMS, exp, sig, expiry - 1000)).toBe(true);
    expect(verifyProfileRecapLink(PARAMS, exp, sig, expiry)).toBe(false);
    expect(verifyProfileRecapLink(PARAMS, exp, sig, expiry + 60_000)).toBe(false);
  });

  it('refuses a link that claims to last longer than a day', () => {
    // Minted honestly, but read a whole day earlier: its expiry is two days out.
    const { exp, sig } = minted();
    expect(verifyProfileRecapLink(PARAMS, exp, sig, NOW - PROFILE_RECAP_LINK_TTL_SECONDS * 1000)).toBe(false);
  });

  it('refuses a link signed under another secret', () => {
    const { exp, sig } = minted();
    vi.stubEnv('NEXTAUTH_SECRET', 'a-rotated-secret');
    expect(verifyProfileRecapLink(PARAMS, exp, sig, NOW)).toBe(false);
  });

  it('fails closed without NEXTAUTH_SECRET: nothing minted, nothing opens', () => {
    const { exp, sig } = minted();
    vi.stubEnv('NEXTAUTH_SECRET', '');

    expect(isProfileRecapLinkConfigured()).toBe(false);
    expect(createProfileRecapLink(PARAMS, NOW)).toBeNull();
    expect(verifyProfileRecapLink(PARAMS, exp, sig, NOW)).toBe(false);
  });
});

describe('createProfileRecapShareLink', () => {
  const ownerContext = { connectionId: 'recap-link', isAuthenticated: true, userId: 'recap-link-owner' };
  const mint = (input: { month: string; timeZone?: string | null; boardType?: string | null }, ctx: object) =>
    profileRecapShareMutations.createProfileRecapShareLink(undefined, { input }, ctx as ConnectionContext);

  it('signs a link to the caller’s own card in the canonical spelling of their zone', async () => {
    const link = await mint({ month: '2026-11', timeZone: 'australia/sydney', boardType: 'kilter' }, ownerContext);
    const url = new URL(link.url);

    expect(url.pathname).toBe('/og/profile-recap');
    expect(url.searchParams.get('userId')).toBe('recap-link-owner');
    expect(url.searchParams.get('timeZone')).toBe('Australia/Sydney');
    expect(url.searchParams.get('boardType')).toBe('kilter');
    const params = { userId: 'recap-link-owner', month: '2026-11', timeZone: 'Australia/Sydney', boardType: 'kilter' };
    expect(verifyProfileRecapLink(params, url.searchParams.get('exp')!, url.searchParams.get('sig')!)).toBe(true);
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan((PROFILE_RECAP_LINK_TTL_SECONDS - 60) * 1000);
  });

  it('reads a missing or unknown zone as UTC, like the card', async () => {
    const unknown = await mint({ month: '2026-11', timeZone: 'Mars/Olympus_Mons' }, ownerContext);
    const missing = await mint({ month: '2026-11' }, ownerContext);

    expect(new URL(unknown.url).searchParams.get('timeZone')).toBe('UTC');
    expect(new URL(missing.url).searchParams.get('timeZone')).toBe('UTC');
  });

  it('refuses a signed-out caller', async () => {
    await expect(mint({ month: '2026-11' }, { connectionId: 'anon', isAuthenticated: false })).rejects.toThrow(
      /Authentication required/,
    );
  });

  it.each([['2026-13'], ['2099-01'], ['1999-12']])('refuses month %s', async (month) => {
    await expect(mint({ month }, ownerContext)).rejects.toThrow();
  });

  it('refuses an unknown board', async () => {
    await expect(mint({ month: '2026-11', boardType: 'not-a-board' }, ownerContext)).rejects.toThrow();
  });

  it('says sharing is unavailable without NEXTAUTH_SECRET, and mints nothing', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', '');
    await expect(mint({ month: '2026-11' }, ownerContext)).rejects.toMatchObject({
      extensions: { code: 'SERVICE_UNAVAILABLE' },
    });
  });
});
