import { useState } from 'react';
import { View, Image, StyleSheet, PixelRatio, type ViewStyle } from 'react-native';
import { snapToAllowedImageSize } from '@boardsesh/shared-schema';
import { MONOGRAM_PALETTE, monogramHueIndex, monogramLetters } from '@boardsesh/velvet-tokens';
import { Text } from './Text';
import { getInitials } from '../lib/get-initials';
import { gradientBackground } from '../lib/gradient-background';
import { avatarFallbackFill, avatarFallbackInk } from '../theme/colors';
import { useOptionalTheme } from '../providers/theme-provider';

/**
 * What an avatar shows with no photo (or once its photo fails to load):
 * - `initials` (the default): the name's initials in a secondary-label grey on a quiet grey.
 * - `monogram`: a setter monogram, one or two letters on one of eight muted hues
 *   hashed from the name, so a row of setters reads as different people. A photo
 *   loads over it, so the monogram shows until the photo has painted.
 */
export type AvatarFallback = 'initials' | 'monogram';

type AvatarProps = {
  uri?: string | null;
  name?: string | null;
  size?: number;
  /** Overrides the derived label (defaults to `name`). */
  accessibilityLabel?: string;
  /** What shows with no photo. Defaults to `initials`. */
  fallback?: AvatarFallback;
  /**
   * With `fallback="monogram"`: the hue to use, from `monogramHueIndexes` in
   * `@boardsesh/velvet-tokens`, so two neighbours in a row never share a colour.
   * Defaults to the name's own hue.
   */
  monogramHueIndex?: number;
  /**
   * Paint the photo as soon as it is decoded: no Android fade-in, and a saved
   * copy of a versioned photo is used without asking the server. For the header
   * avatar, on screen from launch. Applies to the `initials` fallback only.
   */
  immediate?: boolean;
  testID?: string;
};

/**
 * One fill style per monogram hue, built once: a top-to-bottom gradient with its
 * darker end as the solid colour underneath.
 */
const monogramFillStyles: readonly ViewStyle[] = MONOGRAM_PALETTE.map(({ fillTop, fillBottom }) => ({
  backgroundColor: fillBottom,
  ...gradientBackground(`linear-gradient(to bottom, ${fillTop}, ${fillBottom})`),
}));

/**
 * Request a pre-sized variant for backend-served avatars so the device
 * fetches a small image instead of the full user upload (which can be
 * multiple megapixels). Snaps the display size (× DPR) to a backend-honored
 * bucket via the shared allowlist. Third-party avatar URLs are passed
 * through — the backend can only resize what it stores.
 */
export function sizedAvatarUri(uri: string, displaySize: number): string {
  if (!uri.includes('/static/avatars/')) {
    return uri;
  }
  const bucket = snapToAllowedImageSize(Math.ceil(displaySize * PixelRatio.get()));
  const separator = uri.includes('?') ? '&' : '?';
  return `${uri}${separator}size=${bucket}`;
}

/**
 * An uploaded avatar's `?v=` changes with every upload, so a saved copy of that
 * URL is never out of date. Any other URL keeps the platform's own cache rules.
 */
function isVersionedAvatarUri(uri: string): boolean {
  return uri.includes('/static/avatars/') && /[?&]v=/.test(uri);
}

export function Avatar({
  uri,
  name,
  size = 40,
  accessibilityLabel: accessibilityLabelProp,
  fallback = 'initials',
  monogramHueIndex: monogramHueIndexProp,
  immediate = false,
  testID,
}: AvatarProps) {
  const theme = useOptionalTheme();
  const borderRadius = size / 2;
  // The grey behind a loading photo and under the initials, and the initials' ink.
  // Theme-aware: the light-mode brand violet used to fill it in every scheme. No
  // provider (the root error boundary) takes the light Liquid Glass pair.
  const variant = theme?.variant ?? 'liquidGlass';
  const colorScheme = theme?.colorScheme ?? 'light';
  const neutralFill = avatarFallbackFill[variant][colorScheme];

  const accessibilityLabel = accessibilityLabelProp ?? name ?? undefined;

  // Fall back to initials when the image fails to load (404/unreachable host —
  // e.g. a stored avatarUrl whose backing file is gone). Tracking the failed
  // uri (rather than a boolean) auto-retries when a re-upload produces a new
  // `?v=`-versioned URL.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  // Which photo has painted, tracked by uri for the same reason: a monogram
  // stays under its photo until then (see below).
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const photoUri = uri && uri !== failedUri ? uri : null;

  const fontSize = size * 0.4;
  // Override lineHeight too: the caption1 variant pins it to 16, which is smaller
  // than fontSize once size > 40 and clips the top of the letters. Match it to
  // fontSize so the glyph's line box fits. The letters are part of a fixed-size
  // circle, so they don't follow Dynamic Type (`allowFontScaling={false}` below):
  // at the accessibility sizes they grew past the circle's edge. The name is the
  // avatar's accessibility label.
  const letterStyle = { fontSize, lineHeight: fontSize, fontWeight: '600' } as const;
  const shape = { width: size, height: size, borderRadius };

  if (fallback === 'monogram') {
    const hueIndex = monogramHueIndexProp ?? monogramHueIndex(name ?? '');
    const palette = MONOGRAM_PALETTE[hueIndex] ?? MONOGRAM_PALETTE[0];
    // A photo loads over the monogram rather than over the grey, so a setter
    // row never flashes grey circles. Once the photo has painted, the fill and
    // letters go: nothing can show through a transparent photo or rim its edge.
    const photoShown = photoUri !== null && photoUri === loadedUri;
    return (
      <View
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        style={[styles.fallback, photoShown ? null : (monogramFillStyles[hueIndex] ?? monogramFillStyles[0]), shape]}
      >
        {photoShown ? null : (
          <Text variant="caption1" color={palette.ink} style={letterStyle} allowFontScaling={false}>
            {monogramLetters(name ?? '') || '?'}
          </Text>
        )}
        {photoUri ? (
          // No Android fade: `onLoad` fires as a remote photo's 300 ms fade-in
          // starts, so the monogram would go while the photo is still see-through
          // and the circle would flash the page behind it.
          <Image
            source={{ uri: sizedAvatarUri(photoUri, size) }}
            fadeDuration={0}
            onLoad={() => setLoadedUri(photoUri)}
            onError={() => setFailedUri(photoUri)}
            style={[styles.photo, shape]}
          />
        ) : null}
      </View>
    );
  }

  if (photoUri) {
    return (
      // Uses react-native's core <Image> (not expo-image), so there's no
      // allowDownscaling prop — but none is needed: RCTImageLoader decodes
      // and downscales off the main thread, and sizedAvatarUri requests a
      // ≤280px source, so any resize is trivial. Avatars were never part of
      // the expo-image main-thread hang this PR fixes.
      <Image
        testID={testID}
        source={{
          uri: sizedAvatarUri(photoUri, size),
          ...(immediate && isVersionedAvatarUri(photoUri) ? { cache: 'force-cache' as const } : null),
        }}
        fadeDuration={immediate ? 0 : undefined}
        accessibilityLabel={accessibilityLabel}
        onError={() => setFailedUri(photoUri)}
        style={{ width: size, height: size, borderRadius, backgroundColor: neutralFill }}
      />
    );
  }

  const initials = (name ? getInitials(name) : '') || '?';

  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[styles.fallback, shape, { backgroundColor: neutralFill }]}
    >
      <Text
        variant="caption1"
        color={avatarFallbackInk[variant][colorScheme]}
        style={letterStyle}
        allowFontScaling={false}
      >
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  photo: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});
