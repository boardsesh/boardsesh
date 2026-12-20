import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOARD_RENDER_VERSION } from '@boardsesh/board-render/version';
import { BACKEND_URL } from '../env';
import {
  PAGE_READ_TIMEOUT_MS,
  buildOgImageUrl,
  buildPlaylistOgImageUrl,
  buildPlaceOgImageUrl,
  buildProfileOgImageUrl,
  buildSessionRecapOgImageUrl,
  buildSessionInviteOgImageUrl,
  buildSetterOgImageUrl,
  extractOgImageUrl,
  prewarmShareCaches,
} from '../share-prewarm';

describe('profile, place and recap card URLs', () => {
  it('encodes public identities and slugs', () => {
    expect(buildProfileOgImageUrl('u/1')).toBe(`${BACKEND_URL}/og/profile?user_id=u%2F1`);
    expect(buildPlaceOgImageUrl('gym', 'the crag')).toBe(`${BACKEND_URL}/og/place?kind=gym&slug=the%20crag`);
    expect(buildPlaceOgImageUrl('board', 'garage')).toBe(`${BACKEND_URL}/og/place?kind=board&slug=garage`);
    expect(buildSessionRecapOgImageUrl('s/1')).toBe(`${BACKEND_URL}/og/session?sessionId=s%2F1`);
  });

  it('does not warm the backend session card for daily feed groups', () => {
    expect(buildSessionRecapOgImageUrl('daily:u1:2026-11-20')).toBeNull();
  });
});

/**
 * The app cannot compute the card URL www advertises — that angle comes from
 * `selectCanonicalClimbAngle`, chosen from every angle's ascent counts, and the
 * same climb served at /25/, /40/ and /50/ all advertise `angle=40`. So the app
 * reads the card off the page instead of guessing at it.
 *
 * It used to guess, and the guess was a different cache key at both layers:
 * fetched back to back against production, the app-shaped URL came back MISS
 * while www's came back HIT. The prewarm was heating a URL nobody requests.
 */
describe('extractOgImageUrl', () => {
  // Copied verbatim from a production climb page, entities and all, so this
  // tracks what Next actually emits rather than a tidied-up approximation.
  const REAL_TAG =
    '<meta property="og:image" content="https://ws.boardsesh.com/og/climb?board_name=moonboard&amp;layout_id=2&amp;size_id=1&amp;set_ids=2%2C3%2C4&amp;frames=p50r42p107r43p104r43p141r43p194r44p159r43p88r43&amp;format=jpeg&amp;render_mode=aura&amp;field_color=%23181225&amp;n=Feather+Feet&amp;g=6b%2B%2FV4&amp;s=Jamesmcca826&amp;angle=40"/>';

  it('reads the card off the markup the site really serves', () => {
    const url = extractOgImageUrl(`<html><head>${REAL_TAG}</head><body></body></html>`);

    expect(url).toContain('https://ws.boardsesh.com/og/climb?');
    // The identity params are the whole point: without them this is a different
    // cache entry from the one the unfurler asks for.
    expect(url).toContain('n=Feather+Feet');
    expect(url).toContain('angle=40');
  });

  it('decodes the entities, so the URL is the one the page meant', () => {
    const url = extractOgImageUrl(`<head>${REAL_TAG}</head>`);

    expect(url).not.toContain('&amp;');
    expect(new URL(url ?? '').searchParams.get('g')).toBe('6b+/V4');
    expect(new URL(url ?? '').searchParams.get('s')).toBe('Jamesmcca826');
  });

  it('decodes numeric entities generically, not just the two that came up', () => {
    // Next escapes what it needs to; the decoder should not be a list of the
    // forms one production page happened to contain.
    const url = extractOgImageUrl(
      `<head><meta property="og:image" content="https://ws.boardsesh.com/og/climb?n=A&#38;g=B&#x26;s=C"/></head>`,
    );

    expect(url).toBe('https://ws.boardsesh.com/og/climb?n=A&g=B&s=C');
  });

  it('does not turn a literal &#39; into an apostrophe', () => {
    // `&amp;#39;` is the escaping of the TEXT `&#39;`. Decoding the ampersand
    // before the numeric form would invent a character the page never had.
    const url = extractOgImageUrl(
      `<head><meta property="og:image" content="https://ws.boardsesh.com/og/climb?n=&amp;#39;"/></head>`,
    );

    expect(url).toBe('https://ws.boardsesh.com/og/climb?n=&#39;');
  });

  it('reads a tag whose attributes come in the other order', () => {
    const url = extractOgImageUrl(
      `<head><meta content="https://ws.boardsesh.com/og/climb?x=1" property="og:image"/></head>`,
    );

    expect(url).toBe('https://ws.boardsesh.com/og/climb?x=1');
  });

  it('ignores the other og tags around it', () => {
    const url = extractOgImageUrl(
      `<head>` +
        `<meta property="og:title" content="https://ws.boardsesh.com/og/climb?wrong=1"/>` +
        `<meta property="og:image:width" content="1200"/>` +
        `<meta property="og:image" content="https://ws.boardsesh.com/og/climb?right=1"/>` +
        `</head>`,
    );

    expect(url).toBe('https://ws.boardsesh.com/og/climb?right=1');
  });

  it('refuses a card pointed at someone else, rather than fetching it', () => {
    // The page is ours, but a prewarm that follows whatever a response puts in
    // og:image is a request forwarder pointed at anything that answers.
    expect(
      extractOgImageUrl(`<head><meta property="og:image" content="https://evil.example.com/og/climb?x=1"/></head>`),
    ).toBeNull();
    // Nor a lookalike host that merely starts the same way.
    expect(
      extractOgImageUrl(
        `<head><meta property="og:image" content="https://ws.boardsesh.com.evil.example/og/climb"/></head>`,
      ),
    ).toBeNull();
  });

  it.each([
    'https://ws.boardsesh.com/og/playlist?uuid=pl-1&v=abc',
    'https://ws.boardsesh.com/og/profile?user_id=u1&v=abc',
    'https://ws.boardsesh.com/og/setter?username=Jimmy+Webb&v=abc',
    'https://ws.boardsesh.com/og/session?sessionId=s1&variant=join&v=abc',
    'https://ws.boardsesh.com/og/place?kind=gym&slug=kaserne&v=abc',
  ])('reads a family card on our backend: %s', (card) => {
    expect(extractOgImageUrl(`<head><meta property="og:image" content="${card}"/></head>`)).toBe(card);
  });

  it('follows only the card endpoints, not anything else our backend answers', () => {
    for (const content of [
      'https://ws.boardsesh.com/graphql?query=x',
      'https://ws.boardsesh.com/og/playlists?uuid=x',
      'https://ws.boardsesh.com/og/playlist',
      'https://ws.boardsesh.com/og/../graphql?x=1',
      'https://evil.example.com/og/playlist?uuid=x',
      'https://ws.boardsesh.com.evil.example/og/playlist?uuid=x',
    ]) {
      expect(extractOgImageUrl(`<head><meta property="og:image" content="${content}"/></head>`)).toBeNull();
    }
  });

  it('returns null rather than throwing when there is no card', () => {
    expect(extractOgImageUrl('<html><head><title>no card</title></head><body></body></html>')).toBeNull();
    expect(extractOgImageUrl('')).toBeNull();
    expect(extractOgImageUrl('not html at all')).toBeNull();
  });

  it('does not scan past the head', () => {
    // A climb page is ~326 KB and the real tag sits 1.5% in. Anything claiming
    // to be og:image down in the body is not the page's own metadata.
    const html = `<head><title>t</title></head><body>${'x'.repeat(1000)}<meta property="og:image" content="https://ws.boardsesh.com/og/climb?body=1"/></body>`;

    expect(extractOgImageUrl(html)).toBeNull();
  });
});

describe('prewarmShareCaches', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const PAGE = 'https://www.boardsesh.com/kilter/1/7/1,20/40/view/some-climb';
  const ADVERTISED = 'https://ws.boardsesh.com/og/climb?advertised=1';
  const FALLBACK = 'https://ws.boardsesh.com/og/climb?fallback=1';

  function stubFetch(handler: (url: string, init?: { signal?: AbortSignal }) => Promise<Response> | Response) {
    const fetched: string[] = [];
    const spy = vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
      fetched.push(url);
      return handler(url, init);
    });
    vi.stubGlobal('fetch', spy);
    return fetched;
  }

  function htmlAdvertising(url: string): Response {
    return {
      ok: true,
      text: async () => `<head><meta property="og:image" content="${url}"/></head>`,
    } as Response;
  }

  it('warms the card the page advertises, not just the one the app guessed', async () => {
    // The whole point. The guess is a different cache key at both layers, so
    // warming only it leaves the reader waiting on a cold render of the real
    // card.
    const fetched = stubFetch((url) => (url === PAGE ? htmlAdvertising(ADVERTISED) : ({ ok: true } as Response)));

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(fetched).toContain(ADVERTISED);
  });

  it('starts the backdrop warm before it has read the page', async () => {
    // The sheet is open while the page downloads, so the reader can send before
    // any of this lands. The fallback shares the per-board `ogBase` with the
    // real card, so issuing it first turns the real render into a `base-hit`
    // for whoever asks first — gating it on the page read would leave the
    // backend idle for the whole download.
    const fetched = stubFetch(async (url) => {
      if (url !== PAGE) {
        return { ok: true } as Response;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
      return htmlAdvertising(ADVERTISED);
    });

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(fetched.indexOf(FALLBACK)).toBeLessThan(fetched.indexOf(ADVERTISED));
  });

  it('gives up on a page that never answers, instead of hanging forever', async () => {
    // A stalled page request used to strand the whole prewarm behind it. The
    // stub rejects on abort the way a real fetch does, so this exercises the
    // timeout rather than asserting it exists.
    const fetched = stubFetch((url, init) =>
      url === PAGE
        ? new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          })
        : ({ ok: true } as Response),
    );

    vi.useFakeTimers();
    try {
      const pending = prewarmShareCaches(PAGE, FALLBACK);
      await vi.advanceTimersByTimeAsync(PAGE_READ_TIMEOUT_MS + 1);
      await expect(pending).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }

    // The backdrop went out first and was never gated on the page.
    expect(fetched).toContain(FALLBACK);
  });

  it('falls back to the built URL when the page advertises no card', async () => {
    const fetched = stubFetch((url) =>
      url === PAGE
        ? ({ ok: true, text: async () => '<head><title>no card</title></head>' } as Response)
        : ({ ok: true } as Response),
    );

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(fetched.filter((url) => url !== PAGE)).toEqual([FALLBACK]);
  });

  it('still warms the fallback when the page fetch fails outright', async () => {
    const fetched = stubFetch((url) => {
      if (url === PAGE) {
        throw new Error('offline');
      }
      return { ok: true } as Response;
    });

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(fetched.filter((url) => url !== PAGE)).toEqual([FALLBACK]);
  });

  it('does not read the body of an error page', async () => {
    // A 5xx carries no card, and reading it spends the same ~69 KB to find that
    // out. The fetch itself has already warmed whatever it was going to.
    let bodyRead = false;
    const fetched = stubFetch((url) =>
      url === PAGE
        ? ({
            ok: false,
            text: async () => {
              bodyRead = true;
              return '';
            },
          } as Response)
        : ({ ok: true } as Response),
    );

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(bodyRead).toBe(false);
    expect(fetched).toContain(FALLBACK);
  });

  it('never rejects, whatever fetch does', async () => {
    // Sharing must not depend on priming. A throw here would reach the caller
    // as an unhandled rejection, since nothing awaits it.
    stubFetch(() => {
      throw new Error('everything is broken');
    });

    await expect(prewarmShareCaches(PAGE, FALLBACK)).resolves.toBeUndefined();

    vi.stubGlobal('fetch', undefined);
    await expect(prewarmShareCaches(PAGE, FALLBACK)).resolves.toBeUndefined();
  });

  it('warms a card once when the page advertises the fallback itself', async () => {
    // A public spray wall: the app builds the very URL www advertises, so the
    // page read finds a request already in flight.
    const fetched = stubFetch((url) => (url === PAGE ? htmlAdvertising(FALLBACK) : ({ ok: true } as Response)));

    await prewarmShareCaches(PAGE, FALLBACK);

    expect(fetched.filter((url) => url === FALLBACK)).toHaveLength(1);
  });

  it('does nothing further when there is no card to warm at all', async () => {
    // An unlisted or private spray wall: www advertises no card for it and
    // buildOgImageUrl returns null, so there is nothing to fall back to.
    const fetched = stubFetch(() => ({ ok: true, text: async () => '<head></head>' }) as Response);

    await prewarmShareCaches(PAGE, null);

    expect(fetched).toEqual([PAGE]);
  });
});

describe('family card URLs', () => {
  it('build the token-free card for a playlist, a setter and an invite', () => {
    expect(buildPlaylistOgImageUrl('pl-1')).toBe(`${BACKEND_URL}/og/playlist?uuid=pl-1`);
    expect(buildSetterOgImageUrl('Jimmy Webb/2')).toBe(`${BACKEND_URL}/og/setter?username=Jimmy%20Webb%2F2`);
    expect(buildSessionInviteOgImageUrl('s 1')).toBe(`${BACKEND_URL}/og/session?sessionId=s%201&variant=join`);
  });

  it('warms a family card once when the page advertises it with its data token', async () => {
    // The backend keys the card on its drawn data, so the token-free fallback and
    // www's tokened URL are the same render: a second fetch would only queue.
    const page = 'https://www.boardsesh.com/playlists/pl-1';
    const fallback = buildPlaylistOgImageUrl('pl-1');
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(url);
        return url === page
          ? ({
              ok: true,
              text: async () => `<head><meta property="og:image" content="${fallback}&amp;v=k3x9"/></head>`,
            } as Response)
          : ({ ok: true } as Response);
      }),
    );

    await prewarmShareCaches(page, fallback);
    vi.unstubAllGlobals();

    expect(fetched).toEqual([fallback, page]);
  });
});

describe('buildOgImageUrl for a catalogue board', () => {
  it('warms a versioned Aura card without guessing the canonical climb identity', () => {
    const builtUrl = buildOgImageUrl({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 7,
      setIds: '20,1',
      frames: 'p1145r15p1146r12',
    });
    expect(builtUrl).toBe(
      `${BACKEND_URL}/og/climb?board_name=kilter&layout_id=1&size_id=7&set_ids=1%2C20&frames=p1145r15p1146r12&format=jpeg&render_mode=aura&field_color=%23181225&v=${BOARD_RENDER_VERSION}`,
    );
  });
});

describe('buildOgImageUrl for a spray wall', () => {
  const SPRAY = { boardName: 'spray', layoutId: 4321, sizeId: 4321, setIds: '1', frames: 'p12r42p19r43' } as const;

  // What www's `buildSprayOgImageUrl` puts in a public wall's og:image. Rebuilt
  // here with URLSearchParams, as web builds it, so a drift in either the order
  // or the encoding fails this test instead of quietly warming a second entry.
  function webSprayCardUrl(layoutId: number, frames: string): string {
    const params = new URLSearchParams({
      board_name: 'spray',
      layout_id: String(layoutId),
      size_id: String(layoutId),
      set_ids: '1',
      frames,
      format: 'jpeg',
      v: BOARD_RENDER_VERSION,
    });
    return `${BACKEND_URL}/og/climb?${params}`;
  }

  it('builds exactly the card www advertises for a public wall', () => {
    expect(buildOgImageUrl({ ...SPRAY, sprayVisibility: 'public' })).toBe(webSprayCardUrl(4321, 'p12r42p19r43'));
  });

  it('warms nothing for an unlisted, private or unknown wall', () => {
    // `/og/climb` answers 404 for anything but a public wall, by design.
    expect(buildOgImageUrl({ ...SPRAY, sprayVisibility: 'unlisted' })).toBeNull();
    expect(buildOgImageUrl({ ...SPRAY, sprayVisibility: 'private' })).toBeNull();
    expect(buildOgImageUrl({ ...SPRAY })).toBeNull();
  });

  it('warms nothing for a climb without frames', () => {
    expect(buildOgImageUrl({ ...SPRAY, frames: null, sprayVisibility: 'public' })).toBeNull();
  });
});
