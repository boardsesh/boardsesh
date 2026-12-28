import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { StageNotice } from './WatchStage';

/** What is said where a video would be: that it is loading, or why it isn't there and what helps. */
export function StageSays({ notice, isDim = false }: { notice: StageNotice; isDim?: boolean }) {
  const { t } = useTranslation('video');
  if (notice === 'loading') {
    return (
      <View style={[styles.notice, styles.untouchable]}>
        <ActivityIndicator color={storyColors.label} accessibilityLabel={t('compare.loadingOne')} />
      </View>
    );
  }
  return (
    <View style={[styles.notice, isDim ? styles.dim : null]}>
      <Text variant="body" color={storyColors.label} style={styles.words} accessibilityRole="alert">
        {notice.words}
      </Text>
      {notice.tryAgain ? (
        <Button
          title={notice.action ?? t('sent.tryAgain')}
          variant="tonal"
          over="content"
          loading={notice.isWorking}
          disabled={notice.isWorking}
          onPress={notice.tryAgain}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    padding: spacing[8],
  },
  untouchable: { pointerEvents: 'none' },
  dim: { backgroundColor: 'rgba(0,0,0,0.65)' },
  words: { textAlign: 'center' },
});
