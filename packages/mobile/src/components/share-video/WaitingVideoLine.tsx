import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useUnopenedVideo } from '../../lib/share-video/use-shared-video';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useHurdleWords } from './HurdleView';

/** On the sign-in screen, for somebody who shared a video while they were signed out. */
export function WaitingVideoLine() {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const hurdleWords = useHurdleWords();
  const video = useUnopenedVideo();
  if (video === null) {
    return null;
  }
  const { stage } = video;
  const { title = null, body } = stage.kind === 'failed' ? hurdleWords(stage.problem) : { body: t('share.waiting') };
  return (
    <View style={styles.line} accessible accessibilityLiveRegion="polite">
      <Icon name="video" size={20} color={systemColors.secondaryLabel} />
      <View style={styles.words}>
        {title === null ? null : <Text variant="headline">{title}</Text>}
        <Text variant="subheadline">{body}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    marginBottom: spacing[6],
  },
  words: { flexShrink: 1 },
});
