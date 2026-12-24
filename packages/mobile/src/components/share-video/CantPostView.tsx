import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type CantPostViewProps = {
  video: ReactNode;
  /** We stopped this climber from posting. Everyone else can't post yet. */
  isStopped: boolean;
  /** Null when this phone or this climber has no Compare. */
  onCompare: (() => void) | null;
  onAddLink: () => void;
};

/** For somebody who can't post: what they can do with the video they shared. */
export function CantPostView({ video, isStopped, onCompare, onAddLink }: CantPostViewProps) {
  const { t } = useTranslation('video');
  return (
    <>
      <View style={styles.video}>{video}</View>
      <View style={styles.words}>
        <Text variant="title3" accessibilityRole="header">
          {isStopped ? t('share.stoppedTitle') : t('share.cantPostTitle')}
        </Text>
        <Text variant="body" color={storyColors.secondaryLabel}>
          {isStopped ? t('sent.reason.stopped') : t('share.cantPostBody')}
        </Text>
      </View>
      <InsetGroupedList>
        {onCompare ? <InsetGroupedActionRow icon="compare" label={t('offer.compare')} onPress={onCompare} /> : null}
        <InsetGroupedActionRow icon="link" label={t('link.title')} onPress={onAddLink} />
      </InsetGroupedList>
      <View style={styles.words}>
        {onCompare ? (
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {t('share.compareNote')}
          </Text>
        ) : null}
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('share.linkNote')}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // The card brings the gutter that the page has already.
  video: { marginHorizontal: -spacing[4] },
  words: { gap: spacing[1] },
});
