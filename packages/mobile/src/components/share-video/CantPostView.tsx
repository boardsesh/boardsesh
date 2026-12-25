import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { CantPostReason } from './share-video-step';

type CantPostViewProps = {
  video: ReactNode;
  reason: CantPostReason;
  /** Null when this phone or this climber has no Compare. */
  onCompare: (() => void) | null;
  onAddLink: () => void;
};

/** For somebody who can't post, or not this video: what they can do with the one they shared. */
export function CantPostView({ video, reason, onCompare, onAddLink }: CantPostViewProps) {
  const { t } = useTranslation('video');
  const { title, body } = {
    'not-yet': { title: t('share.cantPostTitle'), body: t('share.cantPostBody') },
    stopped: { title: t('share.stoppedTitle'), body: t('sent.reason.stopped') },
    sideways: { title: t('post.portraitTitle'), body: t('post.sidewaysBody') },
    'not-portrait': { title: t('post.portraitTitle'), body: t('post.notPortraitBody') },
  }[reason];
  return (
    <>
      <View style={styles.video}>{video}</View>
      <View style={styles.words}>
        <Text variant="title3" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="body" color={storyColors.secondaryLabel}>
          {body}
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
