import { memo, useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { reelObstacle } from '../../lib/video-post/reel-plan';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { StickerPreview } from '../highlight-share/StickerPreview';
import { CardActionRow } from '../CardActionRow';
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
function useReelLine({ state, plan, drawn }: ReelShare): string | null {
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
  if (drawn) {
    return t('sent.drawn');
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
  const { state, choices, choice, choose, stickerImage, plan, failure, hasOpened, isSharing, share, drawn } = reel;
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
      drawing: t('sent.drawFailed'),
      'phone-full': t('sent.reason.phoneFull'),
      instagram: t('reel.unopened'),
    }[failure];
  };
  const wrong = canShare ? problem() : null;
  const isMaking = isSharing && drawn !== undefined && drawn.percent !== null;
  const isStuck = canShare && drawn !== undefined && (failure === 'drawing' || failure === 'phone-full');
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
      {isMaking ? <MakingRow percent={drawn.percent ?? 0} onStop={drawn.stop} /> : null}
      {wrong ? (
        <Text variant="footnote" color={brandColors.error} accessibilityRole="alert">
          {wrong}
        </Text>
      ) : null}
      {isStuck ? (
        <InsetGroupedList>
          <InsetGroupedActionRow icon="refresh" label={t('sent.tryAgain')} onPress={share} />
          <InsetGroupedActionRow icon="instagram" label={t('sent.sharePlain')} onPress={drawn.sharePlain} />
        </InsetGroupedList>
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

/** The copy with the stickers on it, on its way. It stops when the phone locks, so the screen stays on. */
function MakingRow({ percent, onStop }: { percent: number; onStop: () => void }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  useKeepAwakeWhile(true, 'reel');
  const spoken = t('sent.makingSpoken');
  useEffect(() => announceQueued(spoken), [spoken]);
  return (
    <CardActionRow
      leading={
        <Text variant="subheadline" numeric color={storyColors.label}>
          {t('sent.making', { percent })}
        </Text>
      }
      leadingKey={spoken}
      primary={{ title: common('actions.cancel'), onPress: onStop, variant: 'text', size: 'small' }}
      testID="reel-making"
    />
  );
}

const styles = StyleSheet.create({ rows: { gap: spacing[3] } });
