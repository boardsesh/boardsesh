import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { reelObstacle } from '../../lib/video-post/reel-plan';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { StickerPreview } from '../highlight-share/StickerPreview';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { SegmentedControl } from '../SegmentedControl';
import { storyColors } from '../story-player/story-palette';
import type { SheetTopBarTrailing } from '../SheetTopBar';
import { Text } from '../Text';
import type { StickerChoice } from './use-reel-handoff';
import type { ReelShare } from './use-reel-share';

export type ReelRowsProps = {
  reel: ReelShare;
  caption: string;
  isCaptionCopied: boolean;
  isLinkAdded: boolean;
  onCopyCaption: () => void;
  onAddLink: () => void;
};

/** The bar's own Share. Undefined while there is nothing to share it with, and once Instagram has been open. */
export function useReelShareAction({
  state,
  plan,
  hasOpened,
  isSharing,
  share,
}: ReelShare): SheetTopBarTrailing | undefined {
  const { t } = useTranslation('video');
  return reelObstacle(state, plan) === null && !hasOpened
    ? { kind: 'send', label: t('sent.share'), prominent: true, loading: isSharing, onPress: share }
    : undefined;
}

/** What Instagram gets, in plain words. We can only open it: whether they share it there we never know. */
function useReelLine({ state, plan }: ReelShare): string | null {
  const { t } = useTranslation('video');
  const obstacle = reelObstacle(state, plan);
  if (obstacle !== null) {
    return {
      checking: null,
      'no-instagram': t('sent.noInstagram'),
      'old-app': t('sent.oldApp'),
      'too-short': t('sent.tooShort'),
      'too-long': t('sent.tooLong'),
    }[obstacle];
  }
  return {
    none: t('sent.tapShare'),
    whole: t('sent.whole'),
    sound: t('sent.withSound'),
    'whole-with-sound': t('sent.wholeWithSound'),
  }[plan.extra];
}

/** Sharing to Reels, under the video on its way: the sticker, the caption, and the link for later. */
export const ReelRows = memo(function ReelRows({
  reel,
  caption,
  isCaptionCopied,
  isLinkAdded,
  onCopyCaption,
  onAddLink,
}: ReelRowsProps) {
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  const { state, choices, choice, choose, stickerImage, plan, failure, hasOpened, isSharing, share } = reel;
  const canShare = reelObstacle(state, plan) === null;
  const line = useReelLine(reel);
  const names: Record<StickerChoice, string> = {
    beta: t('sent.stickerBoard'),
    text: t('sent.stickerName'),
    none: t('sent.stickerNone'),
  };
  const problem = () => {
    if (failure === 'sticker' || (failure === null && choice !== 'none' && stickerImage === null)) {
      return choices.includes('none') ? t('sent.stickerFailedOrNone') : t('sent.stickerFailed');
    }
    if (failure === null) {
      return null;
    }
    return {
      clip: t('sent.clipFailed'),
      'phone-full': t('sent.reason.phoneFull'),
      instagram: t('reel.unopened'),
    }[failure];
  };
  const wrong = canShare ? problem() : null;
  return (
    <View style={styles.rows}>
      {canShare && choices.length > 1 ? (
        <>
          <Text variant="subheadline" emphasized color={storyColors.label}>
            {t('sent.sticker')}
          </Text>
          <SegmentedControl<StickerChoice>
            accessibilityLabel={t('sent.sticker')}
            options={choices.map((key) => ({ key, label: names[key] }))}
            selectedKey={choice}
            onSelect={choose}
          />
        </>
      ) : null}
      {canShare && choice !== 'none' && stickerImage !== null ? (
        <StickerPreview sticker={choice} image={stickerImage} />
      ) : null}
      {line ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {line}
        </Text>
      ) : null}
      {wrong ? (
        <Text variant="footnote" color={brandColors.error} accessibilityRole="alert">
          {wrong}
        </Text>
      ) : null}
      <InsetGroupedList>
        {canShare ? (
          <View style={insetGroupedRowStyles.row} accessible>
            <View style={insetGroupedRowStyles.text}>
              <Text variant="subheadline">{caption}</Text>
            </View>
          </View>
        ) : null}
        {canShare ? (
          <InsetGroupedActionRow
            icon={isCaptionCopied ? 'check.small' : 'copy'}
            label={isCaptionCopied ? t('sent.captionCopied') : t('sent.copyCaption')}
            onPress={onCopyCaption}
          />
        ) : null}
        {canShare && hasOpened ? (
          <InsetGroupedActionRow icon="instagram" label={t('sent.openAgain')} onPress={share} loading={isSharing} />
        ) : null}
        <InsetGroupedActionRow
          icon={isLinkAdded ? 'check.small' : 'link'}
          label={isLinkAdded ? t('sent.linkAdded') : t('sent.addLink')}
          onPress={onAddLink}
        />
      </InsetGroupedList>
      {canShare ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {Platform.OS === 'android' ? t('sent.captionNoteAndroid') : t('sent.captionNote')}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({ rows: { gap: spacing[3] } });
