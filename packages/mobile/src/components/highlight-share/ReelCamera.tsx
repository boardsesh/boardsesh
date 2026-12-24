import { SHARED_EVENTS } from '@boardsesh/analytics';
import { setStringAsync } from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { track } from '../../lib/analytics';
import { openInstagram } from '../../lib/instagram';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

type Props = {
  caption: string;
  boardType: string;
  climbUuid: string;
  variant: 'filled' | 'outlined';
  disabled?: boolean;
  onOpened?: () => void;
};

/** Film without a sticker, including on builds without the native Reel editor. */
export function ReelCamera({ caption, boardType, climbUuid, variant, disabled, onOpened }: Props) {
  const { t } = useTranslation('session');
  const { t: feed } = useTranslation('feed');
  const [feedback, setFeedback] = useState<string>();
  const { systemColors } = useTheme();
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      flight.current?.abort();
      flight.current = null;
    },
    [],
  );

  async function copy(openCamera: boolean) {
    if (!caption || disabled || flight.current) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    setFeedback(undefined);
    try {
      // Even when Copy caption was skipped, arrive in the camera ready to paste.
      const copied = await setStringAsync(caption).catch(() => false);
      if (controller.signal.aborted) {
        return;
      }
      if (!openCamera) {
        if (!copied) {
          setFeedback(feed('betaVideos.instagramCopyFailed'));
          return;
        }
        track(SHARED_EVENTS.BetaCaptionCopied, { boardType, climbUuid });
        setFeedback(t('mobile.betaVideos.captionCopied'));
        return;
      }
      const { opened, usedFallback } = await openInstagram();
      if (controller.signal.aborted) {
        return;
      }
      track(SHARED_EVENTS.BetaInstagramOpened, { boardType, climbUuid, opened, usedFallback });
      if (!opened) {
        setFeedback(t('mobile.betaVideos.instagramOpenFailed'));
        return;
      }
      onOpened?.();
      if (!copied) {
        setFeedback(feed('betaVideos.instagramCopyFailed'));
      } else if (usedFallback) {
        setFeedback(t('mobile.betaVideos.instagramNotInstalled'));
      }
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <>
      <View style={[styles.captionBox, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
        <Text variant="subheadline" style={styles.caption} selectable>
          {caption}
        </Text>
        <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />
        <Button
          title={t('mobile.betaVideos.copyCaption')}
          variant="text"
          icon="copy"
          ignoreContainerSafeArea
          disabled={disabled || busy || !caption}
          onPress={() => copy(false)}
          style={styles.actionButton}
        />
      </View>
      {feedback && (
        <Text variant="footnote" accessibilityLiveRegion="polite">
          {feedback}
        </Text>
      )}
      <Button
        title={t('mobile.betaVideos.openInstagram')}
        variant={variant}
        size="large"
        ignoreContainerSafeArea
        icon="instagram"
        disabled={disabled || busy}
        onPress={() => copy(true)}
        style={styles.actionButton}
      />
    </>
  );
}

const styles = StyleSheet.create({
  captionBox: { borderRadius: borderRadius.lg, paddingHorizontal: spacing[3] },
  caption: { paddingVertical: spacing[2] },
  divider: { height: StyleSheet.hairlineWidth },
  actionButton: { width: '100%' },
});
