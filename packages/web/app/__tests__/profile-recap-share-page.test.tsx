import React from 'react';
import type { Metadata } from 'next';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * The recap share page (`/profile/{id}/recap/{month}`, epic #8682) against a
 * stubbed backend. The backend's summary route is the gate: 200 with the card's
 * numbers, or its one 404 for every refusal. These tests hold the page to
 * turning every 404 into the same `notFound()` and to publishing only checked
 * values, with the owner's signature exactly where an unfurler needs it.
 */

const requestLocale = vi.hoisted(() => ({ value: 'en-US' }));
const notFoundCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-boardsesh-locale': requestLocale.value }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/profile/user_123/recap/2026-11',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    notFoundCalls.count += 1;
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/app/lib/backend-url', () => ({
  getBackendHttpUrl: () => 'http://backend.internal',
  getPublicBackendHttpUrl: () => 'https://ws.boardsesh.com',
}));

const pageModule = await import('@/app/(site)/profile/[user_id]/recap/[period]/page');
const RecapSharePage = pageModule.default;
const { generateMetadata } = pageModule;

const SIG = 'Abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE';
const EXP = '1767225600';
const NOT_FOUND_BODY = JSON.stringify({ error: 'Not found' });

type Summary = {
  displayName: string | null;
  month: string;
  sends: number;
  climbingDays: number;
  soFar: boolean;
  profilePublic: boolean;
};

const PUBLIC_SUMMARY: Summary = {
  displayName: 'Marco',
  month: '2026-11',
  sends: 12,
  climbingDays: 9,
  soFar: false,
  profilePublic: true,
};

let backendAnswer: { status: number; body: string };
let fetchMock: ReturnType<typeof vi.fn>;

function answerWith(status: number, body: unknown) {
  backendAnswer = { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
}

function props(userId: string, period: string, searchParams: Record<string, string | string[]> = {}) {
  return { params: Promise.resolve({ user_id: userId, period }), searchParams: Promise.resolve(searchParams) };
}

/** What a request ended as: metadata and HTML, or the error it threw. */
async function outcome(userId: string, period: string, searchParams: Record<string, string | string[]> = {}) {
  const metadata = await generateMetadata(props(userId, period, searchParams)).catch((error: Error) => error);
  const page = await RecapSharePage(props(userId, period, searchParams)).catch((error: Error) => error);
  return { metadata, page };
}

function fetchedUrls(): URL[] {
  return fetchMock.mock.calls.map(([url]) => new URL(String(url)));
}

function ogImage(metadata: Metadata): string {
  const images = metadata.openGraph?.images;
  const first = Array.isArray(images) ? images[0] : images;
  return typeof first === 'object' && first !== null && 'url' in first ? String(first.url) : String(first);
}

beforeEach(() => {
  requestLocale.value = 'en-US';
  notFoundCalls.count = 0;
  answerWith(200, PUBLIC_SUMMARY);
  fetchMock = vi.fn(async () => new Response(backendAnswer.body, { status: backendAnswer.status }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a public month', () => {
  it('unfurls with the recap image and numbers in climber voice, never indexed', async () => {
    const metadata = await generateMetadata(
      props('user_123', '2026-11', { tz: 'Europe/Amsterdam', utm_source: 'instagram', fbclid: 'x' }),
    );

    expect(metadata.title).toEqual({ absolute: "Marco's November 2026 recap | Boardsesh" });
    expect(metadata.openGraph?.title).toBe("Marco's November 2026 recap");
    expect(metadata.description).toBe(
      'November 2026: 12 sends over 9 days. Log your sends in Boardsesh and get a recap of your own month.',
    );
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.referrer).toBe('no-referrer');
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image' });

    const image = new URL(ogImage(metadata));
    expect(`${image.origin}${image.pathname}`).toBe('https://ws.boardsesh.com/og/profile-recap');
    expect(Object.fromEntries(image.searchParams)).toMatchObject({
      userId: 'user_123',
      month: '2026-11',
      timeZone: 'Europe/Amsterdam',
    });
    expect(image.searchParams.has('sig')).toBe(false);
    expect(image.searchParams.get('v')).toBeTruthy();
    expect(metadata.twitter?.images).toEqual([ogImage(metadata)]);
  });

  it('canonicalises to its own checked URL, with no tracking params and no hreflang list', async () => {
    const metadata = await generateMetadata(
      props('user_123', '2026-11', { tz: 'Europe/Amsterdam', board: 'kilter', utm_campaign: 'spring' }),
    );
    const canonical = '/profile/user_123/recap/2026-11?tz=Europe/Amsterdam&board=kilter';
    expect(metadata.alternates).toEqual({ canonical });
    expect(metadata.openGraph?.url).toBe(canonical);
  });

  it('keeps the locale prefix on the canonical of a localized page', async () => {
    requestLocale.value = 'fr';
    const metadata = await generateMetadata(props('user_123', '2026-11', { tz: 'UTC' }));
    expect(metadata.alternates).toEqual({ canonical: '/fr/profile/user_123/recap/2026-11?tz=UTC' });
    expect(metadata.openGraph?.title).toBe('Le récap de novembre 2026 de Marco');
  });

  it('asks the backend once per request, with checked values only', async () => {
    await outcome('user_123', '2026-11', { tz: 'Mars/Base', board: 'nope', gclid: 'x' });
    const urls = fetchedUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(`${url.origin}${url.pathname}`).toBe('http://backend.internal/og/profile-recap/summary');
      expect(Object.fromEntries(url.searchParams)).toEqual({ userId: 'user_123', month: '2026-11', timeZone: 'UTC' });
    }
  });

  it('renders one h1, the image with alt text, the profile link and a recap_share store link', async () => {
    const html = renderToString(await RecapSharePage(props('user_123', '2026-11', { tz: 'UTC' })));

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('Marco&#x27;s November 2026 recap');
    expect(html).toContain('12 sends over 9 days');
    expect(html).toMatch(/<img[^>]*alt="Marco&#x27;s November 2026 recap: 12 sends over 9 days"/);
    expect(html).toMatch(/<img[^>]*src="https:\/\/ws\.boardsesh\.com\/og\/profile-recap\?userId=user_123/);
    expect(html).toContain('href="/profile/user_123"');
    expect(html).toContain('href="com.boardsesh.app://profile/user_123"');
    // The Play link's referrer carries campaign and link id.
    const decoded = decodeURIComponent(html.replace(/&amp;/g, '&'));
    expect(decoded).toContain('utm_campaign=recap_share');
    expect(decoded).toContain('utm_content=recap-share');
  });

  it('says "so far" for a month still running', async () => {
    answerWith(200, { ...PUBLIC_SUMMARY, sends: 1, climbingDays: 1, soFar: true });
    const metadata = await generateMetadata(props('user_123', '2026-11', { tz: 'UTC' }));
    expect(metadata.description).toBe(
      'November 2026: 1 send over 1 day so far. Log your sends in Boardsesh and get a recap of your own month.',
    );
  });

  it('names a climber with no display name the way the profile does', async () => {
    answerWith(200, { ...PUBLIC_SUMMARY, displayName: null });
    const metadata = await generateMetadata(props('user_123', '2026-11', { tz: 'UTC' }));
    expect(metadata.openGraph?.title).toBe("Climber's November 2026 recap");
  });
});

describe('an owner-signed month', () => {
  const signed = { tz: 'Europe/Amsterdam', exp: EXP, sig: SIG };

  it('passes the signature to the backend and to the image an unfurler fetches', async () => {
    answerWith(200, { ...PUBLIC_SUMMARY, profilePublic: false });
    const metadata = await generateMetadata(props('user_123', '2026-11', { ...signed, utm_source: 'x' }));

    expect(Object.fromEntries(fetchedUrls()[0].searchParams)).toEqual({
      userId: 'user_123',
      month: '2026-11',
      timeZone: 'Europe/Amsterdam',
      exp: EXP,
      sig: SIG,
    });
    const image = new URL(ogImage(metadata));
    expect(image.searchParams.get('sig')).toBe(SIG);
    expect(image.searchParams.get('exp')).toBe(EXP);
    expect(metadata.robots).toEqual({ index: false, follow: true, noimageindex: true });
    // Chat apps re-read og:url; without the signature that read is the 404.
    expect(metadata.openGraph?.url).toBe(`/profile/user_123/recap/2026-11?tz=Europe/Amsterdam&exp=${EXP}&sig=${SIG}`);
  });

  it('does not link a private profile', async () => {
    answerWith(200, { ...PUBLIC_SUMMARY, profilePublic: false });
    const html = renderToString(await RecapSharePage(props('user_123', '2026-11', signed)));
    expect(html).not.toContain('href="/profile/user_123"');
    expect(html).toContain('12 sends over 9 days');
  });
});

describe('every refusal is the same not-found', () => {
  it.each([
    ['a private profile without a signature', 'private_user', { tz: 'UTC' }],
    ['an unknown climber', 'nobody_here', { tz: 'UTC' }],
    ['an expired signature', 'private_user', { tz: 'UTC', exp: EXP, sig: SIG }],
    ['a blocked or deleted climber', 'deleted_user', { tz: 'UTC' }],
  ])('turns the backend 404 for %s into notFound, in the head and the page', async (_case, userId, query) => {
    answerWith(404, NOT_FOUND_BODY);
    const { metadata, page } = await outcome(userId, '2026-11', query);
    expect(metadata).toEqual(new Error('NEXT_NOT_FOUND'));
    expect(page).toEqual(new Error('NEXT_NOT_FOUND'));
    expect(notFoundCalls.count).toBe(2);
  });

  it('gives a private profile and a made-up id the same answer through the same steps', async () => {
    answerWith(404, NOT_FOUND_BODY);
    const privateOutcome = await outcome('private_user', '2026-11', { tz: 'UTC' });
    const privateCalls = fetchMock.mock.calls.length;
    const privateNotFounds = notFoundCalls.count;

    fetchMock.mockClear();
    notFoundCalls.count = 0;
    const unknownOutcome = await outcome('nobody_here', '2026-11', { tz: 'UTC' });

    expect(unknownOutcome).toEqual(privateOutcome);
    expect(fetchMock.mock.calls.length).toBe(privateCalls);
    expect(notFoundCalls.count).toBe(privateNotFounds);
  });

  it.each([
    ['a year', 'user_123', '2026', { tz: 'UTC' }],
    ['half a signature', 'user_123', '2026-11', { tz: 'UTC', sig: SIG }],
    ['a malformed signature', 'user_123', '2026-11', { tz: 'UTC', exp: EXP, sig: 'short' }],
    ['a bad user id', 'user%2F123', '2026-11', { tz: 'UTC' }],
  ])('refuses %s before asking the backend', async (_case, userId, period, query) => {
    const { metadata, page } = await outcome(userId, period, query);
    expect(metadata).toEqual(new Error('NEXT_NOT_FOUND'));
    expect(page).toEqual(new Error('NEXT_NOT_FOUND'));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('a backend that cannot answer', () => {
  it.each([429, 500, 503])('throws on %s rather than serving a false not-found', async (status) => {
    answerWith(status, '{}');
    const { metadata, page } = await outcome('user_123', '2026-11', { tz: 'UTC' });
    expect(metadata).toBeInstanceOf(Error);
    expect((metadata as Error).message).not.toBe('NEXT_NOT_FOUND');
    expect(page).toBeInstanceOf(Error);
    expect(notFoundCalls.count).toBe(0);
  });

  it('never puts the request URL, with its signature, in the error', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      throw new TypeError(`fetch failed: ${url}`);
    });
    const { metadata } = await outcome('user_123', '2026-11', { tz: 'UTC', exp: EXP, sig: SIG });
    expect(metadata).toBeInstanceOf(Error);
    expect(JSON.stringify({ message: (metadata as Error).message, cause: (metadata as Error).cause })).not.toContain(
      SIG,
    );
  });

  it('throws on an answer that is not the summary shape', async () => {
    answerWith(200, { displayName: 'Marco' });
    const { metadata } = await outcome('user_123', '2026-11', { tz: 'UTC' });
    expect(metadata).toBeInstanceOf(Error);
    expect(notFoundCalls.count).toBe(0);
  });
});
