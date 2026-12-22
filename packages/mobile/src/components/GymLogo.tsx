import { memo, useMemo, useState } from 'react';
import { Image, StyleSheet } from 'react-native';
import { resolveGymLogoUri } from '../lib/gym-logo-url';
import { useTheme } from '../providers/theme-provider';
import { avatarFallbackFill } from '../theme/colors';
import { borderRadius as radii } from '../theme/tokens';

export type GymLogoProps = {
  /** The gym's stored `logoUrl`: a backend path or an absolute URL. */
  logoUrl: string | null | undefined;
  /** The square's side, in points. */
  size: number;
  /** Corner radius; the 12pt card corner by default. */
  radius?: number;
  testID?: string;
};

/**
 * A gym's square brand mark, contain-fit on the opaque neutral tile avatars
 * use, so a transparent logo reads on light and dark grounds alike.
 *
 * Renders nothing with no logo, and nothing once the logo fails to load (a
 * file that has gone): the layout around it then looks as it does for a gym
 * without one. Hidden from screen readers, because the gym's name sits next to
 * it everywhere it is drawn. The failure is tracked per URL, so a replaced
 * logo (a new file name) gets a fresh try.
 */
export const GymLogo = memo(function GymLogo({ logoUrl, size, radius = radii.lg, testID }: GymLogoProps) {
  const { variant, colorScheme, systemColors } = useTheme();
  const uri = resolveGymLogoUri(logoUrl);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const tileStyle = useMemo(
    () => [
      styles.tile,
      {
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: avatarFallbackFill[variant][colorScheme],
        borderColor: systemColors.separator,
      },
    ],
    [size, radius, variant, colorScheme, systemColors.separator],
  );
  const source = useMemo(() => (uri ? { uri } : null), [uri]);

  if (!source || uri === failedUri) {
    return null;
  }
  return (
    <Image
      testID={testID}
      source={source}
      resizeMode="contain"
      onError={() => setFailedUri(uri)}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={tileStyle}
    />
  );
});

const styles = StyleSheet.create({
  tile: {
    borderWidth: StyleSheet.hairlineWidth,
    borderCurve: 'continuous',
    overflow: 'hidden',
    flexShrink: 0,
  },
});
