/**
 * OKLab and OKLCH colour maths (Björn Ottosson, 2020), the one copy the apps share.
 *
 * OKLCH is OKLab in polar form: `lightness` 0–1, `chroma` 0 to about 0.37 inside
 * sRGB, `hue` in degrees. It is perceptual, so a palette that holds lightness and
 * chroma and only moves the hue reads as one family: the setter monograms, the
 * tamed playlist cover colours, the contrast oracle's lightness checks.
 *
 * Pure TS: no react-native, no DOM. Hex is sRGB `#RGB` or `#RRGGBB`.
 */

/** OKLab: `[lightness, a (green to red), b (blue to yellow)]`. */
export type Oklab = readonly [lightness: number, greenRed: number, blueYellow: number];

/** OKLCH: OKLab in polar form, hue in degrees 0–360. */
export type Oklch = { lightness: number; chroma: number; hue: number };

/** Linear-light sRGB, each channel 0–1 (outside it means out of gamut). */
export type LinearRgb = readonly [red: number, green: number, blue: number];

/** The lightness and chroma window `clampOklch` holds a colour to. Every bound is optional. */
export type OklchBounds = {
  minLightness?: number;
  maxLightness?: number;
  minChroma?: number;
  maxChroma?: number;
};

/** Below this chroma a colour has no meaningful hue (a grey); `hexToOklch` reports hue 0. */
const ACHROMATIC_CHROMA = 1e-6;

/** How close the gamut search gets to the sRGB edge, in chroma. Far below one 8-bit step. */
const GAMUT_CHROMA_PRECISION = 1e-5;

/** Slack for the float error of a round trip through the matrices. */
const GAMUT_EPSILON = 1e-7;

/** sRGB-encoded channel (0–1) to linear light (IEC 61966-2-1). */
export function srgbChannelToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** Linear-light channel to sRGB-encoded (0–1), clamped to the 0–1 range first. */
export function linearChannelToSrgb(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

/** Linear sRGB to OKLab. */
export function linearSrgbToOklab([red, green, blue]: LinearRgb): Oklab {
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

/** OKLab to linear sRGB. Channels outside 0–1 mean the colour is outside sRGB. */
export function oklabToLinearSrgb([lightness, greenRed, blueYellow]: Oklab): LinearRgb {
  const long = (lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3;
  const medium = (lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3;
  const short = (lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

/** OKLab to OKLCH. A grey (no chroma) gets hue 0. */
export function oklabToOklch([lightness, greenRed, blueYellow]: Oklab): Oklch {
  const chroma = Math.hypot(greenRed, blueYellow);
  if (chroma < ACHROMATIC_CHROMA) {
    return { lightness, chroma, hue: 0 };
  }
  const hue = (Math.atan2(blueYellow, greenRed) * 180) / Math.PI;
  return { lightness, chroma, hue: hue < 0 ? hue + 360 : hue };
}

/** OKLCH to OKLab. */
export function oklchToOklab({ lightness, chroma, hue }: Oklch): Oklab {
  const radians = (hue * Math.PI) / 180;
  return [lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)];
}

/** `#RGB` or `#RRGGBB` (the `#` optional) to sRGB-encoded channels 0–1, or `null`. */
function parseHexChannels(hex: string): LinearRgb | null {
  const digits = hex.trim().replace(/^#/, '');
  const full = digits.length === 3 ? digits.replace(/(.)/g, '$1$1') : digits;
  if (!/^[0-9a-f]{6}$/i.test(full)) {
    return null;
  }
  const packed = Number.parseInt(full, 16);
  return [((packed >> 16) & 255) / 255, ((packed >> 8) & 255) / 255, (packed & 255) / 255];
}

/** A hex colour in OKLCH, or `null` when it isn't `#RGB` / `#RRGGBB`. */
export function hexToOklch(hex: string): Oklch | null {
  const channels = parseHexChannels(hex);
  if (!channels) {
    return null;
  }
  const [red, green, blue] = channels;
  return oklabToOklch(
    linearSrgbToOklab([srgbChannelToLinear(red), srgbChannelToLinear(green), srgbChannelToLinear(blue)]),
  );
}

function linearRgbOf(color: Oklch): LinearRgb {
  return oklabToLinearSrgb(oklchToOklab(color));
}

function linearRgbInGamut(channels: LinearRgb): boolean {
  return channels.every((channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON);
}

/** Whether an OKLCH colour sits inside sRGB, so a screen can show it as written. */
export function isOklchInSrgbGamut(color: Oklch): boolean {
  return linearRgbInGamut(linearRgbOf(color));
}

/**
 * The most chroma sRGB can show at this lightness and hue, up to the colour's own
 * chroma. Lowering chroma alone keeps the lightness and hue the palette was built on;
 * clipping each channel instead would shift both.
 */
function mapIntoSrgbGamut(color: Oklch): Oklch {
  const lightness = Math.min(1, Math.max(0, color.lightness));
  const chroma = Math.max(0, color.chroma);
  const candidate = { lightness, chroma, hue: color.hue };
  if (isOklchInSrgbGamut(candidate)) {
    return candidate;
  }
  let inside = 0;
  let outside = chroma;
  while (outside - inside > GAMUT_CHROMA_PRECISION) {
    const middle = (inside + outside) / 2;
    if (isOklchInSrgbGamut({ lightness, chroma: middle, hue: color.hue })) {
      inside = middle;
    } else {
      outside = middle;
    }
  }
  return { lightness, chroma: inside, hue: color.hue };
}

/**
 * An OKLCH colour as `#RRGGBB` (uppercase). A colour outside sRGB loses chroma, at
 * the same lightness and hue, until it fits.
 */
export function oklchToHex(color: Oklch): string {
  const channels = linearRgbOf(mapIntoSrgbGamut(color));
  const hex = channels
    .map((channel) =>
      Math.round(linearChannelToSrgb(channel) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
  return `#${hex.toUpperCase()}`;
}

/**
 * Hold a colour inside a lightness and chroma window, keeping its hue: how a
 * saturated source colour (a synced circuit's #0000FF) becomes a quiet one that
 * still reads as itself. Pass the result to `oklchToHex`, which also brings it
 * inside sRGB.
 */
export function clampOklch(color: Oklch, bounds: OklchBounds): Oklch {
  const clamp = (value: number, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY) =>
    Math.min(max, Math.max(min, value));
  return {
    lightness: clamp(color.lightness, bounds.minLightness, bounds.maxLightness),
    chroma: clamp(color.chroma, bounds.minChroma, bounds.maxChroma),
    hue: color.hue,
  };
}
