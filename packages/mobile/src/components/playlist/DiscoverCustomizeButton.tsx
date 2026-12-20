import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '../Button';
import { spacing } from '../../theme/tokens';

/** Grows to AX1, then stops: at AX5 the label ran off a 402pt phone. */
const CUSTOMIZE_MAX_FONT_SCALE = 1.7;

/**
 * "Customize Discover" at the foot of the hub: a small outlined button with the
 * sliders glyph, centred. It is rare, so it stays quiet; it is a button, not a
 * violet link, so it does not read like a web footer (round 3).
 */
export const DiscoverCustomizeButton = memo(function DiscoverCustomizeButton({
  title,
  onPress,
}: {
  title: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.row}>
      <Button
        title={title}
        variant="outlined"
        size="small"
        icon="view.options"
        maxFontSizeMultiplier={CUSTOMIZE_MAX_FONT_SCALE}
        // The list footer can mount scrolled out of view.
        ignoreContainerSafeArea
        onPress={onPress}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', paddingBottom: spacing[6] },
});
