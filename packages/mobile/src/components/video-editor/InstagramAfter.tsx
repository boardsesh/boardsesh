import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Platform, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { PostPage } from '../video-post/PostPage';
import { useReelLinkSheet } from '../video-post/use-reel-link-sheet';
import type { ReelShare } from '../video-post/use-reel-share';
import type { VideoPostTarget } from '../video-post/video-post-target';

type InstagramAfterProps = {
  target: VideoPostTarget;
  /** It is on the climb here too, so its reel can go there as well. */
  isPosted: boolean;
  reel: Pick<ReelShare, 'share' | 'isSharing' | 'making'>;
  /** Why it didn't go a second time. */
  problem: string | null;
  onClose: () => void;
};

/** Back from Instagram: the caption, which only fits in there once the video is open, and the reel's own link. */
export function InstagramAfter({ target, isPosted, reel, problem, onClose }: InstagramAfterProps) {
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  const { caption, climb } = target;
  const { boardName, uuid: climbUuid, angle } = climb;
  const { share, isSharing, making } = reel;
  const [isCopied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    await Clipboard.setStringAsync(caption);
    hapticSelection();
    if (isPosted) {
      track(SHARED_EVENTS.BetaCaptionCopied, { boardType: boardName, climbUuid });
    }
    setCopied(true);
  }, [caption, isPosted, boardName, climbUuid]);
  const openAgain = useCallback(() => {
    // The video takes the clipboard with it, so the caption is no longer on it.
    setCopied(false);
    share();
  }, [share]);
  const { open, sheet, isAdded } = useReelLinkSheet();
  const leave = making?.stop ?? onClose;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => back.remove();
  }, [isFocused, leave]);
  return (
    <>
      <PostPage bar={{ title: 'Instagram', leading: { kind: 'close', onPress: leave } }}>
        {problem ? (
          <Text variant="footnote" color={brandColors.error} accessibilityRole="alert">
            {problem}
          </Text>
        ) : null}
        <InsetGroupedList>
          <View style={insetGroupedRowStyles.row} accessible>
            <View style={insetGroupedRowStyles.text}>
              <Text variant="subheadline">{caption}</Text>
            </View>
          </View>
          <InsetGroupedActionRow
            icon={isCopied ? 'check.small' : 'copy'}
            label={isCopied ? t('sent.captionCopied') : t('sent.copyCaption')}
            onPress={copy}
          />
          <InsetGroupedActionRow
            icon="instagram"
            label={making ? t('sent.making', { percent: making.percent }) : t('sent.openAgain')}
            onPress={openAgain}
            loading={isSharing}
          />
          {isPosted ? (
            <InsetGroupedActionRow
              icon={isAdded ? 'check.small' : 'link'}
              label={isAdded ? t('sent.linkAdded') : t('sent.addLink')}
              onPress={() => open({ boardName, climbUuid, angle })}
            />
          ) : null}
        </InsetGroupedList>
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {Platform.OS === 'android' ? t('sent.captionNoteAndroid') : t('sent.captionNote')}
        </Text>
      </PostPage>
      {sheet}
    </>
  );
}
