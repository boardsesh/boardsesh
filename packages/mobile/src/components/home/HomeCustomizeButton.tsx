import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { sizeConfig } from '../Button.types';
import { spacing } from '../../theme/tokens';

/** The small text button under Home's sections, above the feed, that opens the Customize Home sheet. */
export const HomeCustomizeButton = memo(function HomeCustomizeButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('common');
  return (
    <View style={styles.container}>
      <Button
        title={t('mobile.settings.homeSections.customize')}
        icon="view.options"
        variant="text"
        size="small"
        minHeight={44}
        onPress={onPress}
        // It sits in the list header and can mount scrolled out of view.
        ignoreContainerSafeArea
        testID="home-customize"
      />
    </View>
  );
});

/** The icon starts at Home's content inset. SwiftUI's text button has no padding of its own; the others have. */
const BUTTON_INSET = Platform.OS === 'ios' ? 0 : sizeConfig.small.paddingHorizontal;

const styles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
    paddingHorizontal: spacing[4] - BUTTON_INSET,
    paddingBottom: spacing[3],
  },
});
