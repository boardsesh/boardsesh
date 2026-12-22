import { describe, expect, it, vi } from 'vitest';
import { matchShare } from '../match.ts';
import { resolveShare } from '../catalogue.ts';
import { reply } from '../reply.ts';

const uuid = '12345678-1234-4abc-baaa-123456789012';
const link = 'https://portal.kiltergrips.com/search/climbs?angle=35&climbUuid=' + uuid;
const share = { uuid, angle: 35 };
const home = {
  ...share,
  layoutId: 8,
  name: 'My Test!',
  setter: 'Test setter',
  title: 'My Test! · 35°',
  description: 'My Test! by Test setter',
  url:
    'https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/short-slug-' +
    uuid,
  image: 'https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=' + uuid + '&angle=35',
};
const request = (data: unknown) => vi.fn(async () => Response.json(data));

describe('single Kilter shares', () => {
  it('recognises an escaped query separator in a pasted Markdown destination', () => {
    const escaped = link.replace('&', '\\&');
    const title = 'New to Kilter Setting';
    const body = `[Suggested video](https://www.reddit.com/r/kilterboard/comments/abc/example/)

Check out this climb! [${link}](${escaped})`;
    expect(matchShare({ title, body })).toEqual(share);
    expect(
      matchShare({
        title,
        body: body.replace(escaped, escaped.replace('35', '45')),
      }),
    ).toBeUndefined();
  });
  it('matches link posts, Markdown, Reddit entities and repeated identical URLs', () => {
    expect(matchShare({ title: 'Feedback', url: link })).toEqual(share);
    expect(matchShare({ title: '', body: `[${link}](${link})` })).toEqual(share);
    expect(
      matchShare({
        title: link,
        body: '[try it](' + link.replace('&', '&amp;') + ')',
      }),
    ).toEqual(share);
    expect(
      matchShare({
        title: link.split('?')[0] + '?climbUuid=' + uuid + '&angle=35.',
      }),
    ).toEqual(share);
  });
  it.each([
    'V7 at 35°',
    '"My Test" at 35',
    'Can I have some recommendations?',
    link + ' ' + link.replace('35&', '40&'),
    link + ' ' + link.replace('1234', '9999'),
    link + '&angle=35',
    link + '&climbUuid=' + uuid,
    link + ' https://www.boardsesh.com/kilter',
    link.replace('35&', '36&'),
    link.replace('35&', '&'),
    link.slice(0, -1),
    link.replace('.com/', '.com.example/'),
    'https://example.org/?next=' + link,
    '[no bot] ' + link,
    '\\[no bot\\] ' + link,
    'see >! ' + link + ' !<',
    `[${link}](${link.replace('35&', '40&')})`,
    `[${link}](https://example.org)`,
    '> ' + link,
  ])('skips %s', (body) => {
    expect(matchShare({ title: '', body })).toBeUndefined();
  });
});

describe('catalogue', () => {
  it('keeps the exact ID and angle and uses the returned layout', async () => {
    // New metadata fields must not break existing consumers or alter the destination.
    const get = request({ ...home, thumbnail: 'https://other.example' });
    const card = await resolveShare(share, get);
    expect(card?.url).toBe(home.url);
    expect(card?.label).toBe('My Test! by Test setter · Kilter Homewall · 35°');
    expect(card?.image).toBe('https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=' + uuid + '&angle=35');
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('https://api.boardsesh.com/v1/previews/kilter?uuid=' + uuid + '&angle=35', {
      method: 'GET',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });
  it('prefers a bse.sh climb code only after validating the full permalink', async () => {
    const shortUrl = 'https://bse.sh/c/Qjbsiqmx';
    expect((await resolveShare(share, request({ ...home, shortUrl }), { issueShortLink: true }))?.url).toBe(shortUrl);
    expect(
      await resolveShare(share, request({ ...home, shortUrl, url: home.url.replace('/35/', '/40/') }), {
        issueShortLink: true,
      }),
    ).toBeUndefined();
  });
  it.each([
    null,
    42,
    'https://bse.sh/p/Qjbsiqmx',
    'https://bse.sh/c/Qjbsiqmx?x=1',
    'https://bse.sh.invalid/c/Qjbsiqmx',
    'https://bse.sh/c/tooShort1',
    'http://bse.sh/c/Qjbsiqmx',
  ])('uses the full permalink when the short link is unavailable or malformed %s', async (shortUrl) => {
    expect((await resolveShare(share, request({ ...home, shortUrl }), { issueShortLink: true }))?.url).toBe(home.url);
  });
  it('uses a read-only full link when issuance times out', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(Response.json(home));
    expect((await resolveShare(share, send, { issueShortLink: true }))?.url).toBe(home.url);
    expect(send.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'GET']);
  });
  it('respects a service retry delay without falling back to GET', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'Retry-After': '60' } }));
    await expect(resolveShare(share, send, { issueShortLink: true })).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('never retries a hidden climb or a rate limit', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await resolveShare(share, send, { issueShortLink: true })).toBeUndefined();
    await expect(resolveShare(share, send, { issueShortLink: true })).rejects.toThrow();
    expect(send.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'POST']);
  });
  it.each([
    [1, 'original/16x12-super-wide/screw_bolt', 'Original · 16×12 · Bolt-ons + Screw-ons'],
    [1, 'original/7x10-small/bolt', 'Original · 7×10 · Bolt-ons'],
    [1, 'original/12x12-square-without-kickboard/screw', 'Original · 12×12 no kicker · Screw-ons'],
    [8, 'homewall/7x10-auxiliary/aux', 'Homewall · 7×10 · Auxiliary'],
    [8, 'homewall/10x12-mainline/main-kicker_main_aux-kicker', 'Homewall · 10×12 · Mainline + both kickers'],
  ] as const)('accepts layout %s on %s and labels the required kit', async (layoutId, path, setup) => {
    const url = 'https://www.boardsesh.com/kilter/' + path + '/35/view/example-' + uuid;
    const card = await resolveShare(share, request({ ...home, layoutId, url, setup }));
    expect(card?.label).toContain('Kilter ' + setup + ' · 35°');
    expect(card?.url).toBe(url);
  });
  it.each([
    'other/main',
    '10x12-mainline/bolt',
    '10x12-full-ride/main_main',
    '10x12-full-ride/main/extra',
    '10x12-mainline/../main',
  ])('rejects a malformed setup %s', async (path) => {
    const url = 'https://www.boardsesh.com/kilter/homewall/' + path + '/35/view/' + uuid;
    expect(await resolveShare(share, request({ ...home, url }))).toBeUndefined();
  });
  it('retains the portal text reply when there is no image', async () => {
    const url = 'https://www.boardsesh.com/kilter/original/12x14-commercial/screw_bolt/35/view/' + uuid;
    const card = await resolveShare(share, request({ ...home, layoutId: 1, image: null, url }));
    expect(card?.url).toContain('/original/12x14-commercial/screw_bolt/35/view/');
    expect(card?.label).toBe('My Test! by Test setter · Kilter Original · 35°');
    expect(card?.image).toBeUndefined();
  });
  it.each([{ uuid: uuid + '&x=1' }, { uuid: uuid.toUpperCase() }, { angle: 71 }, { angle: 36 }])(
    'does not send invalid lookup parameters %j',
    async (change) => {
      const get = request(home);
      expect(await resolveShare({ ...share, ...change }, get)).toBeUndefined();
      expect(get).not.toHaveBeenCalled();
    },
  );
  it.each([
    { angle: 40 },
    { layoutId: 2 },
    { uuid: 'other' },
    { name: '[click](https://bad.example)' },
    { setter: 'test\nspam' },
    { setter: null },
    { name: undefined },
    { title: null },
    { description: false },
    { url: home.url.replace('www.', 'other.') },
    { url: home.url.replace('/35/', '/40/') },
    { url: home.url.replace('short-slug', '../x') },
    { url: home.url.replace(uuid, uuid.replace('1234', '9999')) },
    { url: home.url + '?extra=1' },
    { layoutId: 1 },
    { image: home.image.replace('35', '40') },
    { image: home.image.replace(uuid, uuid.replace('1234', '9999')) },
    { image: home.image + '&extra=1' },
    { image: undefined },
    { image: 'https://bad.example' },
  ])('skips mismatched or malformed results %j', async (change) => {
    expect(await resolveShare(share, request({ ...home, ...change }))).toBeUndefined();
  });
  it('skips missing climbs and surfaces other failures', async () => {
    expect(await resolveShare(share, async () => new Response(null, { status: 404 }))).toBeUndefined();
    await expect(resolveShare(share, async () => new Response(null, { status: 503 }))).rejects.toThrow(
      'Catalogue unavailable',
    );
  });
});

function services() {
  const post = {
    title: 'Feedback please',
    body: link,
    authorId: 't2_test',
    authorName: 'Example',
    subredditName: 'kilterboard',
    createdAt: new Date(),
    archived: false,
    removed: false,
    locked: false,
    spam: false,
    nsfw: false,
    spoiler: false,
    stickied: false,
    quarantined: false,
  };
  return {
    read: vi.fn(async () => post),
    resolve: vi.fn(async () => ({ url: 'link', label: 'test' })),
    claim: vi.fn(async () => true),
    submit: vi.fn(async () => {}),
  };
}
describe('reply controls', () => {
  it('does nothing until explicitly enabled', async () => {
    const s = services();
    for (const enabled of [undefined, false, 'true']) {
      await reply(enabled, s);
    }
    expect(s.read).not.toHaveBeenCalled();
  });
  it.each([
    { removed: true },
    { authorName: '[deleted]' },
    { locked: true },
    { archived: true },
    { removed: false, removedByCategory: 'automod_filtered' },
    { spam: true },
    { nsfw: true },
    { spoiler: true },
    { stickied: true },
    { quarantined: true },
    { crosspostParentId: 't3_x' },
    { subredditName: 'other' },
    { createdAt: new Date(0) },
    { body: 'V7 at 35°' },
  ])('does not look up %j', async (change) => {
    const s = services();
    Object.assign(await s.read(), change);
    await reply(true, s);
    expect(s.resolve).not.toHaveBeenCalled();
  });
  it('sends one verified reply even when the event is delivered twice', async () => {
    const s = services();
    s.claim.mockResolvedValueOnce(true).mockResolvedValue(false);
    await Promise.all([reply(true, s), reply(true, s)]);
    expect(s.resolve).toHaveBeenCalledWith(share);
    expect(s.submit).toHaveBeenCalledTimes(1);
  });
});
