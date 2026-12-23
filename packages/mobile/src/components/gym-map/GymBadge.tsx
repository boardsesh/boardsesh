import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { mapPinPalette, type MapPinFamily } from '@boardsesh/velvet-tokens';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';

export type GymBadgeProps = {
  /** The pin's board letters ("KT", "M", "K+"). */
  letters: string;
  family: MapPinFamily;
  /** The gym's square logo; letters show until it loads, and stay when it fails. */
  logoUrl?: string | null;
  /** 32 on a row, 48 on the place card. */
  size: 32 | 48;
};

/**
 * A gym's badge in the list and on the place card: its logo when it has one
 * (verdict §10.2), else the board letters on the pin's fill, so a row matches
 * its pin. Decorative for screen readers: the gym's name follows it.
 */
export const GymBadge = memo(function GymBadge({ letters, family, logoUrl, size }: GymBadgeProps) {
  const { systemColors } = useTheme();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showLogo = Boolean(logoUrl) && failedUrl !== logoUrl;
  const box = { width: size, height: size, borderRadius: size === 48 ? 12 : 8 };
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.badge, box, { backgroundColor: mapPinPalette.fills[family] }]}
    >
      <Text
        variant={size === 48 ? 'headline' : 'caption1'}
        color={mapPinPalette.letters[family]}
        emphasized
        numberOfLines={1}
        allowFontScaling={false}
      >
        {letters}
      </Text>
      {showLogo && logoUrl ? (
        <Image
          source={{ uri: logoUrl }}
          contentFit="contain"
          style={[StyleSheet.absoluteFill, box, { backgroundColor: systemColors.tertiaryGroupedBackground }]}
          onError={() => setFailedUrl(logoUrl)}
          accessible={false}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
