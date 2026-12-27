import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { MakingCopy } from './use-smaller-copy';

/** Why nothing on the page can be changed: a video is cropped first, or made smaller. The bar's Cancel stops it. */
export function MakingSmaller({ percent, isCropping }: Pick<MakingCopy, 'percent' | 'isCropping'>) {
  const { t } = useTranslation('video');
  // iOS stops the work when the phone locks.
  useKeepAwakeWhile(true, 'post');
  const spoken = isCropping ? t('post.croppingSpoken') : t('post.makingSpoken');
  useEffect(() => announceQueued(spoken), [spoken]);
  return (
    <ReadableColumn style={styles.line}>
      <Text variant="subheadline" numeric color={storyColors.label} style={styles.words} testID="post-making">
        {isCropping ? t('post.cropping', { percent }) : t('post.making', { percent })}
      </Text>
    </ReadableColumn>
  );
}

const styles = StyleSheet.create({
  line: { paddingVertical: spacing[2] },
  words: { textAlign: 'center', paddingHorizontal: spacing[4] },
});
