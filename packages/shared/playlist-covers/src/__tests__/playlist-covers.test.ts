import { describe, expect, it } from 'vitest';
import { hexToOklch } from '@boardsesh/velvet-tokens';
import {
  COVER_FALLBACK_PALETTE,
  COVER_GREY_CHROMA,
  GRADE_COVER_SINGLE_STEP,
  GRADE_COVER_WHITE_CONTRAST,
  PLAYLIST_MIX_IDENTITIES,
  PLAYLIST_MIX_KINDS,
  coverFallbackGradient,
  coverGroundColor,
  coverSpineColor,
  gradeCoverStops,
  isPlaylistMixKind,
  tameForWhite,
  playlistCoverColors,
  playlistMixKind,
} from '../index';

/** WCAG relative luminance of `#RRGGBB`. */
function relativeLuminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG contrast of white on `#RRGGBB`. */
function whiteContrast(hex: string): number {
  return 1.05 / (relativeLuminance(hex) + 0.05);
}

function oklchOf(hex: string) {
  const color = hexToOklch(hex);
  if (!color) {
    throw new Error(`Not a hex colour: ${hex}`);
  }
  return color;
}

describe('coverSpineColor', () => {
  it('tames the saturated synced-circuit colours and keeps their hue', () => {
    expect(coverSpineColor('#0000FF', 'circuit')).toBe('#335298');
    expect(coverSpineColor('#FF0000', 'circuit')).toBe('#B0564A');
    expect(coverSpineColor('#FF8000', 'circuit')).toBe('#AA5E27');
    for (const source of ['#0000FF', '#FF0000', '#FF8000']) {
      const tamed = oklchOf(coverSpineColor(source, 'circuit'));
      expect(Math.abs(tamed.hue - oklchOf(source).hue)).toBeLessThan(1);
    }
  });

  it('holds lightness to 0.44–0.56 and chroma to 0.12', () => {
    for (const source of ['#0000FF', '#FF00FF', '#00FFFF', '#FF0000', '#00FF00', '#2563EB', '#111144', '#FFE0E0']) {
      const tamed = oklchOf(coverSpineColor(source, 'id'));
      // One 8-bit step of slack: the hex rounds the OKLCH value.
      expect(tamed.lightness).toBeGreaterThanOrEqual(0.44 - 0.005);
      expect(tamed.lightness).toBeLessThanOrEqual(0.56 + 0.005);
      expect(tamed.chroma).toBeLessThanOrEqual(0.12 + 0.005);
    }
  });

  it('lifts yellows and olives to 0.64 so they stay yellow', () => {
    for (const source of ['#FFFF00', '#CA8A04', '#808000']) {
      expect(oklchOf(coverSpineColor(source, 'id')).lightness).toBeCloseTo(0.64, 2);
    }
  });

  it('gives a grey, missing or unreadable colour a palette colour keyed on the id, never grey', () => {
    for (const grey of ['#808080', '#000000', '#FFFFFF', '#374151', '#1F2937', '#64748B', null, undefined, 'red']) {
      const spine = coverSpineColor(grey, 'kids-playlist');
      expect(COVER_FALLBACK_PALETTE).toContain(spine);
      expect(oklchOf(spine).chroma).toBeGreaterThan(COVER_GREY_CHROMA);
    }
    // The same id always gets the same colour; ids spread across the palette.
    expect(coverSpineColor('#808080', 'kids-playlist')).toBe(coverSpineColor(null, 'kids-playlist'));
    const picked = new Set(Array.from({ length: 64 }, (_, index) => coverSpineColor('#808080', `playlist-${index}`)));
    expect(picked.size).toBe(COVER_FALLBACK_PALETTE.length);
  });

  it('leaves the brand violet out of the palette', () => {
    for (const color of COVER_FALLBACK_PALETTE) {
      const { hue } = oklchOf(color);
      expect(Math.abs(hue - 287)).toBeGreaterThan(40);
    }
  });
});

describe('white on a spine', () => {
  it('clears 6:1 on every mix colour and every palette colour', () => {
    for (const kind of PLAYLIST_MIX_KINDS) {
      expect(whiteContrast(PLAYLIST_MIX_IDENTITIES[kind].color)).toBeGreaterThanOrEqual(6);
    }
    for (const color of COVER_FALLBACK_PALETTE) {
      expect(whiteContrast(color)).toBeGreaterThanOrEqual(6);
    }
  });

  it('clears 3:1, the bar for a glyph, on a climber colour tamed anywhere in the window', () => {
    // A sweep of fully saturated hues: the brightest sources the clamp sees.
    for (let hue = 0; hue < 360; hue += 15) {
      const source = `#${[0, 120, 240]
        .map((offset) => {
          const distance = Math.min(Math.abs(hue - offset), 360 - Math.abs(hue - offset));
          return Math.round(Math.max(0, Math.min(1, 2 - distance / 60)) * 255)
            .toString(16)
            .padStart(2, '0');
        })
        .join('')}`;
      expect(whiteContrast(coverSpineColor(source, 'sweep'))).toBeGreaterThanOrEqual(3);
    }
    // The darker end of the window clears 6:1: #0000FF → #335298.
    expect(whiteContrast(coverSpineColor('#0000FF', 'circuit'))).toBeGreaterThanOrEqual(6);
  });
});

describe('coverGroundColor and coverFallbackGradient', () => {
  it('darken the spine in its own hue', () => {
    const ground = oklchOf(coverGroundColor('#0000FF', 'circuit'));
    expect(ground.lightness).toBeCloseTo(0.24, 2);
    expect(ground.chroma).toBeLessThanOrEqual(0.05 + 0.005);
    expect(Math.abs(ground.hue - oklchOf('#335298').hue)).toBeLessThan(3);

    const [top, bottom] = coverFallbackGradient('#0000FF', 'circuit');
    expect(top).toBe('#335298');
    expect(oklchOf(bottom).lightness).toBeCloseTo(0.26, 2);
    expect(oklchOf(bottom).chroma).toBeLessThanOrEqual(0.06 + 0.005);
  });

  it('follow the palette colour for a grey playlist', () => {
    const spineHue = oklchOf(coverSpineColor('#808080', 'kids')).hue;
    expect(Math.abs(oklchOf(coverGroundColor('#808080', 'kids')).hue - spineHue)).toBeLessThan(5);
    expect(coverFallbackGradient('#808080', 'kids')[0]).toBe(coverSpineColor('#808080', 'kids'));
  });
});

describe('Boardsesh mixes', () => {
  it('give every kind its own colour and emoji', () => {
    const colors = new Set(PLAYLIST_MIX_KINDS.map((kind) => PLAYLIST_MIX_IDENTITIES[kind].color));
    const emojis = new Set(PLAYLIST_MIX_KINDS.map((kind) => PLAYLIST_MIX_IDENTITIES[kind].emoji));
    expect(colors.size).toBe(PLAYLIST_MIX_KINDS.length);
    expect(emojis.size).toBe(PLAYLIST_MIX_KINDS.length);
    expect(PLAYLIST_MIX_IDENTITIES['crowd-favorites']).toEqual({ color: '#8B3C31', emoji: '🔥' });
    expect(PLAYLIST_MIX_IDENTITIES['hidden-gems']).toEqual({ color: '#066370', emoji: '💎' });
    expect(PLAYLIST_MIX_IDENTITIES.fresh).toEqual({ color: '#336627', emoji: '🌱' });
    expect(PLAYLIST_MIX_IDENTITIES['new-benchmarks']).toEqual({ color: '#705301', emoji: '⭐' });
  });

  it("paint a mix in its kind's colour whatever colour it was saved with", () => {
    const colors = playlistCoverColors({ color: '#D65A4F', playlistId: 'cf', mixKind: 'crowd-favorites' });
    expect(colors.spine).toBe('#8B3C31');
    expect(colors.gradient[0]).toBe('#8B3C31');
    // A climber's playlist is tamed instead.
    expect(playlistCoverColors({ color: '#FF0000', playlistId: 'mine' }).spine).toBe('#B0564A');
  });

  it("reads the kind from the server's generatedKind, else from a Boardsesh list's icon", () => {
    expect(playlistMixKind({ generatedKind: 'hidden-gems' })).toBe('hidden-gems');
    expect(playlistMixKind({ isGeneratedRecommendation: true, icon: 'LocalFireDepartmentOutlined' })).toBe(
      'crowd-favorites',
    );
    expect(playlistMixKind({ isGeneratedRecommendation: true, icon: 'DiamondOutlined' })).toBe('hidden-gems');
    expect(playlistMixKind({ isGeneratedRecommendation: true, icon: 'EnergySavingsLeafOutlined' })).toBe('fresh');
    expect(playlistMixKind({ isGeneratedRecommendation: true, icon: 'StarOutlined' })).toBe('new-benchmarks');
    expect(playlistMixKind({ isGeneratedRecommendation: true, icon: 'SomethingNew' })).toBeNull();
  });

  it("never makes a climber's playlist a mix, whatever icon it carries", () => {
    expect(playlistMixKind({ isGeneratedRecommendation: false, icon: 'StarOutlined' })).toBeNull();
    expect(playlistMixKind({ icon: 'LocalFireDepartmentOutlined' })).toBeNull();
    expect(playlistMixKind({ generatedKind: 'not-a-kind', isGeneratedRecommendation: false })).toBeNull();
    expect(isPlaylistMixKind('fresh')).toBe(true);
    expect(isPlaylistMixKind(null)).toBe(false);
  });
});

describe('grade covers', () => {
  // Every V grade's colour (@boardsesh/board-constants grade-colors), V0 to V17.
  const GRADE_COLORS = [
    '#FFD400',
    '#FFB300',
    '#FF9100',
    '#FF6D2E',
    '#FF5026',
    '#F03E3E',
    '#E22A2A',
    '#CF1F3C',
    '#B81A5A',
    '#9E1A78',
    '#7E1C8E',
    '#9C27B0',
    '#7B1FA2',
    '#6A1B9A',
    '#5C1A87',
    '#4A148C',
    '#38006B',
    '#2A0054',
  ];

  it('tames every grade colour so white type holds 4.5:1, keeping its hue', () => {
    for (const color of GRADE_COLORS) {
      const tamed = tameForWhite(color);
      expect(whiteContrast(tamed)).toBeGreaterThanOrEqual(GRADE_COVER_WHITE_CONTRAST);
      const source = hexToOklch(color);
      const out = hexToOklch(tamed);
      if (!source || !out) {
        throw new Error(`unreadable ${color}`);
      }
      const hueShift = Math.abs(((out.hue - source.hue + 540) % 360) - 180);
      expect(hueShift).toBeLessThan(6);
    }
  });

  it('leaves a colour that already carries white alone', () => {
    expect(tameForWhite('#4A148C')).toBe('#4A148C');
  });

  it('runs low grade to high grade, with white readable at every point between', () => {
    for (let low = 0; low < GRADE_COLORS.length; low += 1) {
      for (let high = low; high < GRADE_COLORS.length; high += 1) {
        const stops = gradeCoverStops(GRADE_COLORS[low], GRADE_COLORS[high]);
        for (const stop of stops) {
          expect(whiteContrast(stop)).toBeGreaterThanOrEqual(GRADE_COVER_WHITE_CONTRAST);
        }
        for (let step = 0; step <= 20; step += 1) {
          expect(whiteContrast(mixHex(stops[0], stops[1], step / 20))).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('runs one grade from its tamed colour to a darker step of it', () => {
    const [light, dark] = gradeCoverStops('#FF5026', '#FF5026');
    expect(light).toBe(tameForWhite('#FF5026'));
    const lightOklch = hexToOklch(light);
    const darkOklch = hexToOklch(dark);
    if (!lightOklch || !darkOklch) {
      throw new Error('unreadable stops');
    }
    expect(lightOklch.lightness - darkOklch.lightness).toBeCloseTo(GRADE_COVER_SINGLE_STEP, 2);
    expect(gradeCoverStops('#FF5026', null)).toEqual([light, dark]);
  });
});

/** Two `#RRGGBB` colours mixed in sRGB, as a two-stop gradient draws them. */
function mixHex(first: string, second: string, share: number): string {
  const parse = (hex: string) => {
    const value = Number.parseInt(hex.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  const from = parse(first);
  const to = parse(second);
  return `#${from
    .map((channel, index) =>
      Math.round(channel * (1 - share) + to[index] * share)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
