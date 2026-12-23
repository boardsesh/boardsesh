import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { matchShare } from '../match.ts';
import { resolveShare } from '../catalogue.ts';
import { contentFor } from '../reply.ts';

const compact = '9c148ce710184d489401fc7c17caee4c';
const home =
  'https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/gfo-scheune-a-tribute-to-thringen-' +
  compact;
const body = 'About this climb [' + home + '](' + home + ') is verified.';
const expected = { path: new URL(home).pathname };
const shareEndpoint = 'https://api.boardsesh.com/v1/previews/share';
const image = shareEndpoint + '.jpg?' + new URLSearchParams(expected);
const row = {
  title: 'Test problem · 35°',
  description: 'Test problem by Example',
  url: home,
  image,
};

describe('Boardsesh climb URLs', () => {
  it('preserves the shared angle and returns only the image', async () => {
    expect(matchShare({ title: '', body })).toEqual(expected);
    const card = await resolveShare(expected, async () => Response.json(row));
    expect(contentFor(expected, card!)).toEqual({ image: image + '&surface=reddit' });
    expect(contentFor(expected, { label: 'x', url: home })).toBeUndefined();
  });
  it('also matches dashed IDs and bare domains with a query', () => {
    const uuid = '12345678-1234-4abc-baaa-123456789012';
    const url =
      'https://boardsesh.com/kilter/original/12x14-commercial/screw_bolt/40/view/my-example-' + uuid + '?from=share';
    expect(matchShare({ title: '', url })).toEqual({ path: new URL(url).pathname });
  });
  it.each([compact, '12345678-1234-4abc-baaa-123456789012'])('normalizes only the final Kilter ID %s', (uuid) => {
    const path = '/kilter/original/12x14-commercial/screw_bolt/40/view/My-Example-' + uuid;
    const url = 'https://www.boardsesh.com' + path.replace(uuid, uuid.toUpperCase());
    expect(matchShare({ title: '', url })).toEqual({ path });
  });
  it('rejects a different setup for the same climb and angle', async () => {
    const url = home.replace('10x12-full-ride/main-kicker_main_aux-kicker_aux', '10x12-mainline/main');
    expect(await resolveShare(expected, async () => Response.json({ ...row, url }))).toBeUndefined();
    const alternate = shareEndpoint + '.jpg?' + new URLSearchParams({ path: new URL(url).pathname });
    expect(await resolveShare(expected, async () => Response.json({ ...row, image: alternate }))).toBeUndefined();
  });
  it.each([
    home + ' ' + home.replace('/35/', '/40/'),
    home.replace('www.', 'untrusted.'),
    home.replace('.com/', '.com.example/'),
    home.replace('/view/', '/list/'),
    home.replace('35/', '36/'),
    home.slice(0, -1),
    '[no bot] ' + home,
    '> ' + home,
  ])('ignores invalid or ambiguous links %s', (text) => {
    expect(matchShare({ title: text })).toBeUndefined();
  });
});

const sdk = vi.hoisted(() => ({
  listener: vi.fn(),
  getPostById: vi.fn(),
  getCommentById: vi.fn(),
  getCurrentSubreddit: vi.fn(),
  submitComment: vi.fn(),
  upload: vi.fn(),
  getAll: vi.fn(),
  set: vi.fn(),
}));
vi.mock('@devvit/web/server', async (importActual) => {
  const { RichTextBuilder } = await importActual<typeof import('@devvit/web/server')>();
  return {
    RichTextBuilder,
    createServer: (handler: () => void) => {
      sdk.listener = vi.fn(handler);
      return { listen: vi.fn() };
    },
    getServerPort: () => 0,
    context: { appSlug: 'boardsesh-links', subredditName: 'kilterboard' },
    media: sdk,
    settings: sdk,
    redis: sdk,
    reddit: sdk,
  };
});
import '../server.ts';

const source = {
  authorId: 't2_example',
  authorName: 'Climber',
  subredditName: 'kilterboard',
  createdAt: new Date(),
  body,
};
const post = { ...source, title: 'Climb', id: 't3_example' };
const comment = { ...source, id: 't1_example', postId: post.id };
async function trigger(input: unknown) {
  const req = Object.assign(Readable.from([JSON.stringify(input)]), { method: 'POST', url: '/internal/kilter' });
  const res = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() };
  await sdk.listener(req, res);
  expect(res.writeHead).toHaveBeenCalledWith(200, { 'Content-Type': 'application/json', 'Content-Length': 2 });
  expect(res.end).toHaveBeenCalledWith('{}');
}
const event = { type: 'CommentCreate', post, comment, author: { name: source.authorName } };
describe('Reddit delivery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    sdk.getAll.mockResolvedValue({ reply: true });
    sdk.getPostById.mockResolvedValue({ ...post, createdAt: new Date(0) });
    sdk.getCommentById.mockResolvedValue(comment);
    sdk.getCurrentSubreddit.mockResolvedValue({ settings: { allowedMediaInComments: ['static'] } });
    sdk.set.mockResolvedValue('OK');
    sdk.upload.mockResolvedValue({ mediaUrl: 'https://i.redd.it/test.jpg' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(row)),
    );
  });
  it.each([
    '/playlists/abc',
    '/setter/Some%20Setter',
    '/profile/climber_1',
    '/profile/climber_1/recap/2026-08?tz=Europe%2FBerlin&board=kilter',
    '/gym/downtown',
    '/b/home',
    '/join/123',
    '/session/daily:abc:2026-01-01',
    '/session/daily:board:abc:def',
    '/b/play/35/list',
    '/profile/play/recap/2026-08',
    '/b/home/35/list',
    '/session/abc',
    '/moonboard/layout/size/sets/40/view/' + compact,
    '/kilter/original/12x14-commercial/screw_bolt/40/view/example-' + compact,
    '/kilter/original/16x12-super-wide/bolt/35/view/example-' + compact,
    '/kilter/homewall/7x10-mainline/main/35/view/example-' + compact,
    '/b/wall/35/view/' + compact,
  ])('replies to %s with only the matching graphic', async (path) => {
    const url = 'https://www.boardsesh.com' + path;
    const query = new URLSearchParams({ path });
    const base = 'https://api.boardsesh.com/v1/previews/share';
    const image = base + '.jpg?' + query;
    const current = { ...comment, body: 'Try this! ' + url };
    sdk.getCommentById.mockResolvedValue(current);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ url, image, title: 'Test', description: 'Test' }));
    await trigger({ ...event, comment: current });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      base + '?' + query,
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    );
    expect(sdk.upload).toHaveBeenCalledWith({ url: image + '&surface=reddit', type: 'image' });
    expect(JSON.parse(sdk.submitComment.mock.calls[0][0].richtext.build())).toEqual({
      document: [{ e: 'img', mediaUrl: 'https://i.redd.it/test.jpg' }],
    });
  });
  it.each([
    '/profile/a/recap/2025',
    '/join/123?invite=secret',
    '/setter/%zz',
    '/setter/a%2Fb',
    '/b/home?wall=x',
    '/session/daily:abc:2026-01-01?wall=secret',
    '/playlists/a?invite=abc',
    '/profile/u/recap/2026-08?tz=UTC&exp=123&sig=abc',
    '/settings',
    '/playlists/abc ' + home,
  ])('does not request %s', async (path) => {
    const current = { ...comment, body: 'https://boardsesh.com' + path };
    sdk.getCommentById.mockResolvedValue(current);
    await trigger({ ...event, comment: current });
    expect(fetch).not.toHaveBeenCalled();
    expect(sdk.submitComment).not.toHaveBeenCalled();
  });
  it('strips tracking and rejects a substituted image', async () => {
    const url = 'https://www.boardsesh.com/playlists/training';
    const share = matchShare({ title: '', url: url + '?utm_source=email' });
    expect(share).toEqual({ path: '/playlists/training' });
    expect(await resolveShare(share!, async () => Response.json({ ...row, url }))).toBeUndefined();
  });
  it.each(['c', 'b', 'p', 's', 'u', 'g', 't'])(
    'previews a pasted short %s code as an image alone without fetching bse.sh',
    async (prefix) => {
      const code = '/' + prefix + '/Qjbsiqmx';
      const short = 'https://bse.sh' + code;
      const query = new URLSearchParams({ path: '/share-links' + code });
      const base = 'https://api.boardsesh.com/v1/previews/share';
      const image = base + '.jpg?' + query;
      const current = { ...comment, body: short };
      sdk.getCommentById.mockResolvedValue(current);
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ url: short, image, title: 'Test', description: 'Test' }));
      await trigger({ ...event, comment: current });
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        base + '?' + query,
        expect.objectContaining({ method: 'GET', redirect: 'error' }),
      );
      expect(sdk.upload).toHaveBeenCalledWith({ url: image + '&surface=reddit', type: 'image' });
      expect(JSON.parse(sdk.submitComment.mock.calls[0][0].richtext.build())).toEqual({
        document: [{ e: 'img', mediaUrl: 'https://i.redd.it/test.jpg' }],
      });
    },
  );
  it.each([
    'https://bse.sh/c/invalid',
    'https://bse.sh/c/Qjbsiqmx?invite=private',
    'https://bse.sh/c/Qjbsiqmx#secret',
    'https://bse.sh.invalid/c/Qjbsiqmx',
    'https://bse.sh/z/Qjbsiqmx',
    'https://bse.sh/c/Qjbsiqmx ' + home,
  ])('skips %s', (title) => {
    expect(matchShare({ title })).toBeUndefined();
  });
  it.each(['https://bse.sh/c/Qjbsiqmx', undefined])('uses a neutral climb link with short URL %s', async (shortUrl) => {
    const uuid = '12345678-1234-4abc-baaa-123456789012';
    const url = 'https://www.boardsesh.com/kilter/homewall/7x10-mainline/main/35/view/example-' + uuid;
    const image = 'https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=' + uuid + '&angle=35';
    const portal = { ...post, body: 'https://portal.kiltergrips.com/search/climbs?angle=35&climbUuid=' + uuid };
    sdk.getPostById.mockResolvedValue(portal);
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        ...row,
        uuid,
        shortUrl,
        angle: 35,
        layoutId: 8,
        name: 'Test problem',
        setter: 'Example',
        setup: 'Homewall · 7×10 · Mainline',
        url,
        image,
      }),
    );
    await trigger({ type: 'PostCreate', post: portal });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/previews/kilter?uuid=' + uuid),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(sdk.upload).toHaveBeenCalledExactlyOnceWith({ url: image + '&surface=reddit', type: 'image' });
    const { document } = JSON.parse(sdk.submitComment.mock.calls[0][0].richtext.build());
    expect(document).toEqual([
      { e: 'par', c: [{ e: 'text', t: 'Test problem by Example · Kilter Homewall · 7×10 · Mainline · 35°' }] },
      {
        e: 'par',
        c: [
          { e: 'link', t: 'View climb', u: shortUrl ?? url },
          { e: 'text', t: ' · Automated reply' },
        ],
      },
      { e: 'img', mediaUrl: 'https://i.redd.it/test.jpg' },
    ]);
  });
  it('does not route unknown events to the parent post', async () => {
    await trigger({ post });
    await trigger({ ...event, type: 'CommentUpdate' });
    expect(sdk.getAll).not.toHaveBeenCalled();
    expect(sdk.getPostById).not.toHaveBeenCalled();
  });
  it.each(['CommentCreate', 'PostCreate'])('submits just one image to the right parent for %s', async (type) => {
    if (type === 'PostCreate') {
      sdk.getPostById.mockResolvedValue(post);
    }
    await trigger({ ...event, type });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      shareEndpoint + '?' + new URLSearchParams(expected),
      expect.objectContaining({ method: 'GET' }),
    );
    const id = type === 'PostCreate' ? post.id : comment.id;
    expect(sdk.set).toHaveBeenCalledWith('reply:' + id, '1', expect.objectContaining({ nx: true }));
    expect(sdk.submitComment).toHaveBeenCalledTimes(1);
    expect(sdk.upload).toHaveBeenCalledWith({ url: image + '&surface=reddit', type: 'image' });
    const submitted = sdk.submitComment.mock.calls[0][0];
    expect(submitted.id).toBe(id);
    expect(JSON.parse(submitted.richtext.build())).toEqual({
      document: [{ e: 'img', mediaUrl: 'https://i.redd.it/test.jpg' }],
    });
  });
  it.each([new Response(null, { status: 404 }), Response.json({ ...row, image: null })])(
    'skips a missing climb or missing image without claiming a reply',
    async (response) => {
      vi.mocked(fetch).mockResolvedValueOnce(response);
      await trigger(event);
      expect(sdk.set).not.toHaveBeenCalled();
      expect(sdk.upload).not.toHaveBeenCalled();
      expect(sdk.submitComment).not.toHaveBeenCalled();
    },
  );
  it.each([image.replace('api.', 'other.'), image + '&surface=reddit'])('rejects altered JPEG URL %s', async (url) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...row, image: url }));
    await trigger(event);
    expect(sdk.set).not.toHaveBeenCalled();
    expect(sdk.upload).not.toHaveBeenCalled();
    expect(sdk.submitComment).not.toHaveBeenCalled();
  });
  it('never posts a fallback when uploads fail, images are disabled or disallowed', async () => {
    sdk.upload.mockRejectedValueOnce(Error('test failure'));
    await trigger(event);
    sdk.getCurrentSubreddit.mockResolvedValueOnce({ settings: { allowedMediaInComments: [] } });
    await trigger(event);
    sdk.getAll.mockResolvedValueOnce({ reply: true, diagram: false });
    await trigger(event);
    expect(sdk.upload).toHaveBeenCalledTimes(1);
    expect(sdk.submitComment).not.toHaveBeenCalled();
  });
  it('ignores app replies, filtered comments and locked threads', async () => {
    await trigger({ ...event, author: { name: 'boardsesh-links' } });
    sdk.getCommentById.mockResolvedValueOnce({ ...comment, removed: true });
    await trigger(event);
    sdk.getPostById.mockResolvedValueOnce({ ...post, locked: true });
    await trigger(event);
    expect(fetch).not.toHaveBeenCalled();
    expect(sdk.submitComment).not.toHaveBeenCalled();
  });
});
