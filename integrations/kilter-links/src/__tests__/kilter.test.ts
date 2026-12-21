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
  setter_username: 'Test setter',
  difficulty: '7a+/V7',
  statsAngle: 35,
  frames: 'p12r15p13r14',
  is_hidden: false,
  is_draft: false,
  compatibleSizeIds: [25],
};
const request = (data: unknown, errors?: unknown) => vi.fn(async () => Response.json({ data, errors }));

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
    const get = request({ home, original: null });
    const card = await resolveShare(share, get);
    expect(card?.url).toBe(
      'https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/my-test-' +
        uuid,
    );
    expect(card?.label).toBe('My Test! by Test setter · Kilter Homewall · 35°');
    const image = new URL(card!.image!);
    expect(image.origin + image.pathname).toBe('https://ws.boardsesh.com/og/climb');
    expect(Object.fromEntries(image.searchParams)).toEqual({
      board_name: 'kilter',
      layout_id: '8',
      size_id: '25',
      set_ids: '26,27,28,29',
      frames: home.frames,
      format: 'jpeg',
      render_mode: 'aura',
      field_color: '#181225',
      n: home.name,
      g: '7a+/V7',
      s: home.setter_username,
      angle: '35',
    });
    expect(get).toHaveBeenCalledWith(
      'https://ws.boardsesh.com/graphql',
      expect.objectContaining({
        body: expect.stringContaining(JSON.stringify({ id: uuid, angle: 35 })),
      }),
    );
    const original = {
      ...home,
      layoutId: 1,
      compatibleSizeIds: [7],
      frames: 'unsupported',
    };
    const other = await resolveShare(share, request({ home: null, original }));
    expect(other?.url).toContain('/original/12x14-commercial/screw_bolt/35/view/');
    expect(other?.image).toBeUndefined();
  });
  it.each([{ statsAngle: 15 }, { statsAngle: null }, { difficulty: '' }, { difficulty: 'V7&angle=15' }])(
    'keeps the graphic without an unreliable grade for %j',
    async (change) => {
      const card = await resolveShare(share, request({ home: { ...home, ...change }, original: null }));
      const params = new URL(card!.image!).searchParams;
      expect(params.has('g')).toBe(false);
      expect(params.get('angle')).toBe('35');
    },
  );
  it.each([
    { is_hidden: true },
    { is_draft: true },
    { angle: 40 },
    { layoutId: 1 },
    { uuid: 'other' },
    { compatibleSizeIds: [9] },
    { name: '[click](https://bad.example)' },
    { setter_username: 'test\nspam' },
  ])('skips %j', async (change) => {
    expect(await resolveShare(share, request({ home: { ...home, ...change }, original: null }))).toBeUndefined();
  });
  it('rejects incomplete, missing and ambiguous results', async () => {
    await expect(resolveShare(share, request({ home }))).rejects.toThrow();
    await expect(resolveShare(share, request({ home, original: null }, [{}]))).rejects.toThrow();
    expect(await resolveShare(share, request({ home, original: home }))).toBeUndefined();
    expect(await resolveShare(share, request({ home: null, original: null }))).toBeUndefined();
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
