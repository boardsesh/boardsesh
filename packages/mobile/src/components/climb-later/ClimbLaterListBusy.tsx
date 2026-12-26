import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { topBarFor } from '../../theme/top-bar';
import { ActivityIndicator } from '../ActivityIndicator';

/** In the place of the list's ⋯ while it counts or clears: in sight at any scroll, and nothing to tap. */
export function ClimbLaterListBusy({ isClearing }: { isClearing: boolean }) {
  const { t } = useTranslation('playlists');
  const { variant } = useTheme();
  const { iconTarget } = topBarFor(variant);
  return (
    <View
      style={[styles.target, { minWidth: iconTarget, minHeight: iconTarget }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={
        isClearing ? t('library.smart.climbLater.clear.running') : t('library.smart.climbLater.clear.counting')
      }
    >
      <ActivityIndicator size="small" />
    </View>
  );
}

const styles = StyleSheet.create({
  target: { alignItems: 'center', justifyContent: 'center' },
});
