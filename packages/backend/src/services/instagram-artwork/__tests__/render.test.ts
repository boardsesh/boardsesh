import { fileURLToPath } from 'node:url';
import * as ogFamily from '@boardsesh/board-render/og-family';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as boardRenderer from '../../board-render';
import * as avatars from '../../og-family/load-avatar';
import type { ArtworkModel } from '../model';
import { renderInstagramArtwork } from '../render';
import { chartMarkup } from '../render-chart';
import { artworkCopy } from '../render-copy';
import * as frame from '../render-frame';

const art = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', frames: 'p1080r15p1202r12' };
const climb = {
  kind: 'climb',
  name: 'Rock & Roll <V>',
  angle: 40,
  board: 'Kilter Original',
  grade: 'V5',
  setter: 'Zoe',
  art,
} as const;
const stats = {
  sends: 11,
  flashes: 3,
  hardest: 'V5 / 6C',
  bars: [
    { grade: 'V4 / 6B', difficulty: 18, count: 9 },
    { grade: 'V5 / 6C', difficulty: 20, count: 2 },
  ],
};
const session = { kind: 'session', ...stats, durationMinutes: 87, crew: null } as const;
const recap = { sends: 11, climbingDays: 2, sessions: 3, flashes: 3, hardest: null };
const month: ArtworkModel = {
  kind: 'month',
  hardest: null,
  recap: {
    ...recap,
    kind: 'full',
    month: '2026-11',
    today: null,
    climbedDates: ['2026-11-01', '2026-11-30'],
  },
};
const year: ArtworkModel = {
  kind: 'year',
  hardest: null,
  recap: {
    ...recap,
    year: 2026,
    soFar: true,
    topBoard: null,
    months: Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, '0')}`,
      sends: index === 0 ? 11 : 0,
      upcoming: index >= 9,
    })),
  },
};
const examples: ArtworkModel[] = [
  climb,
  { kind: 'playlist', name: 'Power hour', climbCount: 23, gradeRange: 'V2–V5', art },
  { kind: 'profile', ...stats, name: 'A Very Long Name & Many <Words> '.repeat(5), avatarUrl: null },
  session,
  month,
  year,
];

beforeAll(async () => {
  process.env.BOARD_IMAGES_ROOT ??= fileURLToPath(new URL('../../../../../web/public', import.meta.url));
  await boardRenderer.initBoardRenderer();
  await boardRenderer.waitForBoardRenderWarmup();
});
afterEach(() => vi.restoreAllMocks());

async function rgbAt(image: Buffer, left: number, top: number) {
  const pixel = await sharp(image).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return Array.from(pixel);
}

describe('Instagram artwork', () => {
  it.each(examples)('renders $kind as a full-screen card and two transparent stickers', async (model) => {
    const card = await renderInstagramArtwork(model, 'card', true);
    expect(await sharp(card).metadata()).toMatchObject({ format: 'png', width: 1080, height: 1920 });
    expect((await sharp(card).stats()).isOpaque).toBe(true);

    const minimal = await renderInstagramArtwork(model, 'minimal', true);
    const visual = await renderInstagramArtwork(model, 'visual', true);
    for (const sticker of [minimal, visual]) {
      expect(await sharp(sticker).metadata()).toMatchObject({ format: 'png', width: 900, hasAlpha: true });
      expect((await sharp(sticker).stats()).channels[3]).toMatchObject({ min: 0, max: 255 });
    }
    expect((await sharp(visual).metadata()).height).toBeGreaterThan((await sharp(minimal).metadata()).height);
  });

  it('keeps dark contours on light footage and omits the footer for direct shares', async () => {
    const direct = await renderInstagramArtwork(climb, 'minimal', false);
    const saved = await renderInstagramArtwork(climb, 'minimal', true);
    expect((await sharp(direct).metadata()).height).toBeLessThan((await sharp(saved).metadata()).height);
    const flattened = await sharp(direct).flatten({ background: '#ffffff' }).png().toBuffer();
    expect((await sharp(flattened).stats()).channels[0].min).toBeLessThan(100);
    const portrait = await renderInstagramArtwork(climb, 'card', false);
    const savedPortrait = await renderInstagramArtwork(climb, 'card', true);
    const footer = (image: Buffer) =>
      sharp(image).extract({ left: 300, top: 1600, width: 480, height: 90 }).png().toBuffer();
    expect((await sharp(await footer(portrait)).stats()).channels[0].max).toBeLessThan(180);
    expect((await sharp(await footer(savedPortrait)).stats()).channels[0].max).toBeGreaterThan(220);
  });

  it('keeps the full board inside the transparent Beta sticker and omits the board caption', async () => {
    const image = await renderInstagramArtwork(climb, 'beta', true);
    const { width, height } = await sharp(image).metadata();
    const pixels = await sharp(image).raw().toBuffer();
    expect(pixels[3]).toBe(0);
    expect(pixels.at(-1)).toBe(0);
    // The board includes unlit holds far from both selected ones in this climb.
    const unlit = await sharp(image)
      .extract({ left: Math.floor(width / 4), top: Math.floor(height / 3), width: 100, height: 100 })
      .png()
      .toBuffer();
    const [red, , , alpha] = (await sharp(unlit).stats()).channels;
    expect(red.stdev).toBeGreaterThan(10);
    expect(alpha.mean).toBeGreaterThan(100);
    expect((await renderInstagramArtwork({ ...climb, board: 'Hidden board name' }, 'beta', true)).equals(image)).toBe(
      true,
    );
    const direct = await renderInstagramArtwork(climb, 'beta', false);
    expect((await sharp(direct).metadata()).height).toBeLessThan(height);
  });

  it('preserves the selected mirror, grade and angle on a Beta sticker', async () => {
    const tension = {
      ...climb,
      art: { boardName: 'tension', layoutId: 10, sizeId: 10, setIds: '12,13,14,15', frames: 'p310r1p629r2p678r3' },
    };
    const image = await renderInstagramArtwork(tension, 'beta', false);
    const mirrored = await renderInstagramArtwork(
      { ...tension, art: { ...tension.art, mirrored: true } },
      'beta',
      false,
    );
    expect(mirrored.equals(image)).toBe(false);
    for (const patch of [{ grade: 'V4 / 6B' }, { angle: 35 }]) {
      const updated = await renderInstagramArtwork({ ...tension, ...patch }, 'beta', false);
      expect(updated.equals(image)).toBe(false);
    }
  });

  it('renders only the name, grade * angle and wordmark on a transparent Text sticker', async () => {
    const lettering = vi.spyOn(frame, 'lettering');
    const board = vi.spyOn(boardRenderer, 'renderSessionCardArt');
    const icon = vi.spyOn(boardRenderer, 'noteOgIconState');
    const saved = await renderInstagramArtwork(climb, 'text', true);
    expect(lettering.mock.calls.map(([row]) => row.text)).toEqual([climb.name, 'V5 * 40°', 'Boardsesh']);
    expect(board).not.toHaveBeenCalled();
    expect(icon).not.toHaveBeenCalled();
    expect((await sharp(saved).stats()).channels[3]).toMatchObject({ min: 0, max: 255 });

    lettering.mockClear();
    const story = await renderInstagramArtwork({ ...climb, grade: null }, 'text', false);
    expect(lettering.mock.calls.map(([row]) => row.text)).toEqual([climb.name, '40°']);
    expect((await sharp(story).metadata()).height).toBeLessThan((await sharp(saved).metadata()).height);
  });

  it.each(['beta', 'text'] as const)('rejects %s for non-climb exports', async (style) => {
    await expect(renderInstagramArtwork(session, style, true)).rejects.toThrow('require a climb');
  });

  it('keeps the wordmark if the icon is unavailable', async () => {
    vi.spyOn(ogFamily, 'OG_FAMILY_ICON_PATH', 'get').mockReturnValue('/missing/og-app-icon.png');
    const iconState = vi.spyOn(boardRenderer, 'noteOgIconState');
    const image = await renderInstagramArtwork(climb, 'minimal', true);
    expect(iconState).toHaveBeenCalledWith(expect.any(String), 'instagram');
    const wordmark = await sharp(image).extract({ left: 225, top: 438, width: 450, height: 78 }).png().toBuffer();
    expect((await sharp(wordmark).stats()).channels[0].max).toBeGreaterThan(220);
  });

  it.each(['card', 'minimal', 'visual'] as const)(
    'shows only authorised photos and neutral silhouettes in a crew %s',
    async (style) => {
      const png = await sharp({ create: { width: 160, height: 160, channels: 3, background: '#ff0000' } })
        .png()
        .toBuffer();
      const fetch = vi.spyOn(avatars, 'loadCardAvatar').mockResolvedValue({ png, digest: 'red' });
      const crew = { count: 2, avatarUrls: ['https://example.com/allowed.png', null] };
      const image = await renderInstagramArtwork({ ...session, crew }, style, true);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(crew.avatarUrls[0]);
      const card = style === 'card';
      const center = card ? 540 : 450;
      const offset = card ? 39 : 34;
      const headY = card ? 587 : 296;
      expect(await rgbAt(image, center - offset, headY)).toEqual([255, 0, 0]);
      expect(await rgbAt(image, center + offset, headY)).toEqual([209, 202, 221]);
    },
  );

  it('uses the selected grades, angle and extra context only in the appropriate layouts', () => {
    expect(artworkCopy(climb, false).metrics.map(({ text }) => text)).toEqual(['V5', '40°']);
    expect(artworkCopy(climb, true).metrics.at(-1)).toEqual({ label: 'Setter', text: 'Zoe' });
    expect(artworkCopy(session, true).metrics.map(({ text }) => text)).toEqual(['3', 'V5 / 6C', '1h 27m']);
    expect(artworkCopy(month, false).eyebrow).toBe('November 2026');
    expect(artworkCopy(year, true).eyebrow).toBe('2026 so far');
  });

  it('keeps a cover for playlists without a featured climb and avoids inventing graded sends', () => {
    const playlist = { kind: 'playlist', name: 'Next trip', climbCount: 0, gradeRange: null, art: null } as const;
    expect(chartMarkup(playlist, false)).toContain('<path');
    expect(artworkCopy(playlist, true).metrics).toEqual([{ label: 'Climbs', text: '0' }]);
    expect(chartMarkup({ ...session, bars: [] }, false)).toContain('No graded sends');
  });

  it('draws the actual active days, future months and grade columns', () => {
    expect(chartMarkup(month, false).match(/<circle/g)).toHaveLength(30);
    expect(chartMarkup(month, true).match(/<circle[^>]*fill="(?!none)/g)).toHaveLength(2);
    expect(chartMarkup(year, true).match(/<rect/g)).toHaveLength(12);
    expect(chartMarkup(year, false).match(/stroke-dasharray/g)).toHaveLength(3);
    const chart = chartMarkup(session, false);
    expect(chart.match(/<rect/g)).toHaveLength(2);
    for (const label of ['V5', '6C', '9', '2']) {
      expect(chart).toContain(`>${label}</text>`);
    }
  });
});
