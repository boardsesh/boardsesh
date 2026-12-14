/**
 * @boardsesh/playlist-covers: what a playlist cover is made of, as data.
 *
 * A cover is artwork, the same in light and dark mode. Its colour comes from the
 * playlist's own colour, tamed in OKLCH so a synced circuit's #0000FF or #FF0000
 * stops reading as a paint chart, and a Boardsesh mix always gets the colour and
 * emoji of its kind, so climbers learn the lanes. Spec: "Rules for every
 * direction" and "Boardsesh mixes" in the Discover round-3 cover-art report.
 *
 * Kept apart from `normalizePlaylistColor`: the colour form saves and shows the
 * colour the climber picked; only a cover tames it.
 *
 * Pure TS: no react-native, no DOM, so the web app can draw the same covers.
 */
import { clampOklch, hexToOklch, oklchToHex, srgbChannelToLinear, type Oklch } from '@boardsesh/velvet-tokens';

// --- Taming a colour ---------------------------------------------------------

/**
 * The window a cover's spine (or its whole colour field, when it has no climb
 * render) sits in. Lightness 0.44–0.56 keeps a colour recognisable without
 * glowing; chroma 0.12 is about a third of sRGB's most saturated blue.
 *
 * White on a spine: every mix colour and every palette colour carries it at 6:1
 * or better. A climber's colour tamed to the top of the window carries it at
 * about 4.8:1 (#FF0000 → #B0564A: 4.9:1), and a yellow at 0.64 at about 3.3:1.
 * That is enough for the emoji and glyph a cover carries; nothing sets text on
 * a spine.
 */
export const COVER_SPINE = { minLightness: 0.44, maxLightness: 0.56, maxChroma: 0.12 } as const;

/**
 * Yellows and olives (OKLCH hues 70–115) go muddy brown below lightness 0.6, so
 * they sit at 0.64 instead.
 */
export const COVER_OLIVE_HUES = { from: 70, to: 115, lightness: 0.64 } as const;

/** The ground behind a climb render: the spine's hue, dark and nearly grey. */
export const COVER_GROUND = { lightness: 0.24, maxChroma: 0.05 } as const;

/** The dark end of the fallback gradient: the spine's hue, deep enough for white. */
export const COVER_GRADIENT_END = { lightness: 0.26, maxChroma: 0.06 } as const;

/**
 * Below this chroma a colour reads as grey on a cover, and its hue is noise. A
 * grey cover is the one look a cover never has, so a grey playlist colour (and a
 * missing one) takes a palette colour instead.
 */
export const COVER_GREY_CHROMA = 0.05;

/**
 * The colours a grey (or colourless) playlist gets, picked by its id so the same
 * playlist always gets the same one. Eight hues spread round the wheel, clear of
 * the brand violet (~287, kept for action and selection) and of the olive band,
 * at a lightness where white clears 6:1.
 */
export const COVER_FALLBACK_HUES = [10, 40, 60, 140, 170, 200, 230, 340] as const;
export const COVER_FALLBACK_FILL = { lightness: 0.47, chroma: 0.09 } as const;

/** The fallback palette as `#RRGGBB`, indexed like `COVER_FALLBACK_HUES`. */
export const COVER_FALLBACK_PALETTE: readonly string[] = COVER_FALLBACK_HUES.map((hue) =>
  oklchToHex({ lightness: COVER_FALLBACK_FILL.lightness, chroma: COVER_FALLBACK_FILL.chroma, hue }),
);

/** FNV-1a, 32-bit: spreads short ids (a smart list's type, a uuid) across the palette. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** The fallback palette colour for a playlist id, as OKLCH. */
function fallbackOklch(playlistId: string): Oklch {
  const hue = COVER_FALLBACK_HUES[fnv1a(playlistId) % COVER_FALLBACK_HUES.length];
  return { lightness: COVER_FALLBACK_FILL.lightness, chroma: COVER_FALLBACK_FILL.chroma, hue };
}

function isOliveHue(hue: number): boolean {
  return hue >= COVER_OLIVE_HUES.from && hue <= COVER_OLIVE_HUES.to;
}

/** The spine colour in OKLCH: the source tamed into the window, or the id's palette colour. */
function spineOklch(hex: string | null | undefined, playlistId: string): Oklch {
  const source = hex ? hexToOklch(hex) : null;
  if (!source || source.chroma < COVER_GREY_CHROMA) {
    return fallbackOklch(playlistId);
  }
  if (isOliveHue(source.hue)) {
    return {
      lightness: COVER_OLIVE_HUES.lightness,
      chroma: Math.min(source.chroma, COVER_SPINE.maxChroma),
      hue: source.hue,
    };
  }
  return clampOklch(source, {
    minLightness: COVER_SPINE.minLightness,
    maxLightness: COVER_SPINE.maxLightness,
    maxChroma: COVER_SPINE.maxChroma,
  });
}

/**
 * A playlist colour tamed for a cover's spine (or whole colour field): its hue
 * kept, lightness held to 0.44–0.56 (0.64 for yellows and olives), chroma at most
 * 0.12. A grey, missing or unreadable colour takes a palette colour keyed on
 * `playlistId`, so a cover is never grey. Returns `#RRGGBB`.
 *
 * #0000FF → #335298, #FF0000 → #B0564A, #FF8000 → #AA5E27.
 */
export function coverSpineColor(hex: string | null | undefined, playlistId: string): string {
  return oklchToHex(spineOklch(hex, playlistId));
}

/** The dark ground behind a cover's climb render: the spine's hue at lightness 0.24, chroma ≤ 0.05. */
export function coverGroundColor(hex: string | null | undefined, playlistId: string): string {
  const spine = spineOklch(hex, playlistId);
  return oklchToHex({
    lightness: COVER_GROUND.lightness,
    chroma: Math.min(spine.chroma, COVER_GROUND.maxChroma),
    hue: spine.hue,
  });
}

/**
 * A cover with no climb to show: a diagonal gradient from the spine colour
 * (top-left) to a deep shade of it (bottom-right), with the emoji on top.
 */
export function coverFallbackGradient(hex: string | null | undefined, playlistId: string): readonly [string, string] {
  const spine = spineOklch(hex, playlistId);
  return [
    oklchToHex(spine),
    oklchToHex({
      lightness: COVER_GRADIENT_END.lightness,
      chroma: Math.min(spine.chroma, COVER_GRADIENT_END.maxChroma),
      hue: spine.hue,
    }),
  ];
}

// --- Boardsesh mixes -----------------------------------------------------------

/**
 * The kinds of list Boardsesh makes, by the slug `DiscoverablePlaylist.generatedKind`
 * returns. The first four exist today; the last four are the Discover lanes #8224
 * brings, here so their covers are settled before they ship.
 */
export const PLAYLIST_MIX_KINDS = [
  'crowd-favorites',
  'hidden-gems',
  'fresh',
  'new-benchmarks',
  'trending',
  'crew-sent',
  'beta-wanted',
  'feedback-wanted',
] as const;
export type PlaylistMixKind = (typeof PLAYLIST_MIX_KINDS)[number];

export function isPlaylistMixKind(value: unknown): value is PlaylistMixKind {
  return typeof value === 'string' && (PLAYLIST_MIX_KINDS as readonly string[]).includes(value);
}

/** A mix kind's fixed look: its spine colour (`#RRGGBB`, already tame) and its emoji. */
export type PlaylistMixIdentity = { color: string; emoji: string };

/**
 * Each kind always gets the same colour and emoji, whatever colour the list was
 * saved with, so a climber can tell the lanes apart at a glance. Every colour
 * carries white at 6:1 or better.
 */
export const PLAYLIST_MIX_IDENTITIES: Readonly<Record<PlaylistMixKind, PlaylistMixIdentity>> = {
  'crowd-favorites': { color: '#8B3C31', emoji: '🔥' },
  'hidden-gems': { color: '#066370', emoji: '💎' },
  fresh: { color: '#336627', emoji: '🌱' },
  'new-benchmarks': { color: '#705301', emoji: '⭐' },
  trending: { color: '#843B61', emoji: '📈' },
  'crew-sent': { color: '#285994', emoji: '🤝' },
  'beta-wanted': { color: '#056180', emoji: '🎥' },
  'feedback-wanted': { color: '#4D586F', emoji: '💬' },
};

/**
 * The icon name each Boardsesh job saves on its lists (`cohort-playlists.ts`,
 * `new-benchmark-playlists.ts` in `@boardsesh/db`). A query that doesn't select
 * `generatedKind` can still tell the kind from it.
 */
const MIX_KIND_BY_ICON: Readonly<Record<string, PlaylistMixKind>> = {
  LocalFireDepartmentOutlined: 'crowd-favorites',
  DiamondOutlined: 'hidden-gems',
  EnergySavingsLeafOutlined: 'fresh',
  StarOutlined: 'new-benchmarks',
};

/** The fields `playlistMixKind` reads. Every one is optional: queries select different sets. */
export type PlaylistMixKindSource = {
  generatedKind?: string | null;
  isGeneratedRecommendation?: boolean | null;
  icon?: string | null;
};

/**
 * Which Boardsesh mix a playlist is, or null for a climber's own. The server's
 * `generatedKind` when the query selected it; else, for a list the server marks
 * as Boardsesh-made, the icon its job saved. A climber's playlist is never a mix,
 * whatever icon it carries.
 */
export function playlistMixKind(playlist: PlaylistMixKindSource): PlaylistMixKind | null {
  if (isPlaylistMixKind(playlist.generatedKind)) {
    return playlist.generatedKind;
  }
  if (!playlist.isGeneratedRecommendation || !playlist.icon) {
    return null;
  }
  return MIX_KIND_BY_ICON[playlist.icon] ?? null;
}

// --- One cover's colours -------------------------------------------------------

/** What a cover paints, all `#RRGGBB`. */
export type PlaylistCoverColors = {
  /** The spine, or the whole colour field. */
  spine: string;
  /** Behind a climb render. */
  ground: string;
  /** A cover with no climb to show: top-left to bottom-right. */
  gradient: readonly [string, string];
};

export type PlaylistCoverInput = {
  /** The saved colour, already normalised (`#RRGGBB`), or null. */
  color: string | null | undefined;
  /** Keys the palette colour a grey or missing colour gets: the playlist's uuid, a smart list's type. */
  playlistId: string;
  /** A Boardsesh mix takes its kind's colour instead of `color`. */
  mixKind?: PlaylistMixKind | null;
};

/** A cover's colours: the mix kind's fixed colour, or the playlist's own, tamed. */
export function playlistCoverColors({ color, playlistId, mixKind }: PlaylistCoverInput): PlaylistCoverColors {
  if (mixKind) {
    // The identity colours are already tame; clamping them again would lift the
    // darker ones into the window and shift them.
    const mixColor = PLAYLIST_MIX_IDENTITIES[mixKind].color;
    const [, gradientEnd] = coverFallbackGradient(mixColor, playlistId);
    return { spine: mixColor, ground: coverGroundColor(mixColor, playlistId), gradient: [mixColor, gradientEnd] };
  }
  return {
    spine: coverSpineColor(color, playlistId),
    ground: coverGroundColor(color, playlistId),
    gradient: coverFallbackGradient(color, playlistId),
  };
}

// --- Grade covers --------------------------------------------------------------

/**
 * The least contrast white type keeps on a grade cover's ground. WCAG asks 4.5:1
 * for text; the extra 0.1 leaves room for the soft grain drawn over the ground.
 */
export const GRADE_COVER_WHITE_CONTRAST = 4.6;
/** A grade colour's chroma on a cover, at most: the brightest grade oranges go loud above it. */
export const GRADE_COVER_MAX_CHROMA = 0.19;
/** How far a one-grade cover's dark corner sits below its light one, in OKLCH lightness. */
export const GRADE_COVER_SINGLE_STEP = 0.1;
/** Taming stops here, even if white would want darker: below it every hue reads as black. */
const GRADE_COVER_MIN_LIGHTNESS = 0.15;
const GRADE_COVER_LIGHTNESS_STEP = 0.01;

/** WCAG relative luminance of `#RRGGBB`, or null for anything else. */
function luminance(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return null;
  }
  const value = Number.parseInt(match[1], 16);
  const [red, green, blue] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) =>
    srgbChannelToLinear(channel / 255),
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** White's contrast ratio on `#RRGGBB`; 1 for a colour this cannot read. */
export function whiteContrast(hex: string): number {
  const lum = luminance(hex);
  return lum === null ? 1 : 1.05 / (lum + 0.05);
}

/**
 * A colour tamed for white type: its hue kept, chroma capped at
 * {@link GRADE_COVER_MAX_CHROMA}, lightness lowered one OKLCH step at a time
 * until white holds `target`. A colour that already carries white is returned
 * as it is: the V11–V17 purples are dark enough already.
 */
export function tameForWhite(hex: string, target = GRADE_COVER_WHITE_CONTRAST): string {
  const source = hexToOklch(hex);
  if (!source) {
    return hex;
  }
  let lightness = source.lightness;
  let tamed = hex;
  while (whiteContrast(tamed) < target && lightness > GRADE_COVER_MIN_LIGHTNESS) {
    lightness -= GRADE_COVER_LIGHTNESS_STEP;
    tamed = oklchToHex({ ...source, lightness, chroma: Math.min(source.chroma, GRADE_COVER_MAX_CHROMA) });
  }
  return tamed;
}

/**
 * A grade cover's ground, top-left to bottom-right: the low grade's colour to
 * the high grade's, both tamed for white type. One grade (or a missing high
 * end) runs from its tamed colour to a darker step of it. Both stops carry white
 * at {@link GRADE_COVER_WHITE_CONTRAST}; a blend between them can come out a
 * hair lighter (an sRGB mix of two hues), and still carries it at 4.5:1.
 */
export function gradeCoverStops(lowColor: string, highColor: string | null | undefined): readonly [string, string] {
  const low = tameForWhite(lowColor);
  if (!highColor || highColor.toLowerCase() === lowColor.toLowerCase()) {
    const source = hexToOklch(low);
    if (!source) {
      return [low, low];
    }
    return [low, oklchToHex({ ...source, lightness: Math.max(0, source.lightness - GRADE_COVER_SINGLE_STEP) })];
  }
  return [low, tameForWhite(highColor)];
}
