import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Platform, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { openAppSettings } from '../../lib/open-app-settings';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { PostPage } from '../video-post/PostPage';
import type { ReelShare } from '../video-post/use-reel-share';
import type { VideoPostTarget } from '../video-post/video-post-target';
import type { InstagramSequence } from './instagram-source';

type InstagramAfterProps = {
  target: VideoPostTarget;
  sequence?: InstagramSequence;
  /** On Boardsesh too. Nothing is counted about a video that isn't. */
  isPosted: boolean;
  reel: Pick<ReelShare, 'share' | 'isSharing' | 'making' | 'photos' | 'failure'>;
  /** Why it didn't go a second time. */
  problem: string | null;
  onClose: () => void;
};

/** Back from Instagram: the caption, which only fits in there once the video is open. */
export function InstagramAfter({ target, isPosted, reel, problem, sequence, onClose }: InstagramAfterProps) {
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  const { caption, climb } = target;
  const { boardName, uuid: climbUuid } = climb;
  const { share, isSharing, making, photos } = reel;
  const saving = photos?.state === 'saving';
  const saved = photos?.state === 'saved';
  const changed = reel.failure === 'changed' || photos?.state === 'changed';
  const saveProblem =
    photos &&
    {
      ready: null,
      saving: null,
      saved: null,
      denied: t('compareShare.refusedTitle'),
      'phone-full': t('sent.reason.phoneFull'),
      failed: t('compareShare.failedBody'),
      changed: t('reel.checkAgain'),
      missing: t('reel.missingCopy'),
    }[photos.state];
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
  const leave = making?.stop ?? onClose;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving) {
        leave();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, leave, saving]);
  return (
    <PostPage
      bar={{
        title: 'Instagram',
        leading: { kind: 'close', onPress: leave, disabled: saving },
        trailing: sequence?.onNext
          ? {
              kind: 'forward',
              label: t('pager.next'),
              onPress: sequence.onNext,
              disabled: isSharing || saving || sequence.isAdvancing,
            }
          : undefined,
      }}
      about={[sequence?.position]}
    >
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
          disabled={saving || changed || sequence?.isAdvancing}
        />
        {photos ? (
          <InsetGroupedActionRow
            icon={saved ? 'check.small' : 'photo'}
            label={saved ? t('compareShare.saved') : t('compareShare.photos')}
            loading={saving}
            disabled={saved || photos.state === 'missing' || changed || isSharing || sequence?.isAdvancing}
            onPress={photos.save}
          />
        ) : null}
        {photos?.state === 'denied' ? (
          <InsetGroupedActionRow
            icon="settings"
            label={t('linked.openSettings')}
            disabled={isSharing || sequence?.isAdvancing}
            onPress={() => void openAppSettings()}
          />
        ) : null}
      </InsetGroupedList>
      {saveProblem && saveProblem !== problem ? (
        <Text variant="footnote" color={brandColors.error} accessibilityRole="alert">
          {saveProblem}
        </Text>
      ) : null}
      {photos?.state === 'ready' ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('reel.saveHint')}
        </Text>
      ) : null}
      <Text variant="footnote" color={storyColors.secondaryLabel}>
        {Platform.OS === 'android' ? t('sent.captionNoteAndroid') : t('sent.captionNote')}
      </Text>
    </PostPage>
  );
}
