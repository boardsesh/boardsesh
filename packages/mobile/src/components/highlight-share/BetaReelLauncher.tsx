import { SHARED_EVENTS } from '@boardsesh/analytics';
import { materialSurfaces } from '@boardsesh/velvet-tokens';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { cardCorners } from '../../theme/tokens';
import { Button } from '../Button';
import { SegmentedControl } from '../SegmentedControl';
import { Text } from '../Text';
import { useHighlightArtwork } from './use-highlight-artwork';

type StickerChoice = 'beta' | 'text' | 'none';
type Props = { target: ClimbHighlight; caption: string; cameraButton: ReactNode };

/** Keep the beta sheet mounted for attaching the posted link when the climber returns. */
export default function BetaReelLauncher({ target, caption, cameraButton }: Props) {
  const { t } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const [generation] = useState(captureAuthCredentialGeneration);
  const [choice, setChoice] = useState<StickerChoice>('beta');
  const { available, image, send, feedback, busy, retry } = useHighlightArtwork(
    target,
    generation,
    choice === 'none' ? null : choice,
    false,
    () => {
      track(SHARED_EVENTS.BetaInstagramOpened, {
        boardType: target.boardType,
        climbUuid: target.id,
        opened: true,
        usedFallback: false,
      });
    },
    caption,
  );

  if (!available) {
    return <ActivityIndicator accessibilityLabel={common('mobile.highlightShare.loading')} />;
  }
  if (!available.reel) {
    return cameraButton;
  }
  let hint = t('mobile.betaVideos.stickerHint');
  if (feedback === 'invalidClip') {
    hint = common('mobile.highlightShare.clip');
  } else if (image === null || feedback === 'failed') {
    hint = t('mobile.betaVideos.stickerFailed');
  }
  return (
    <>
      <Text variant="subheadline">{t('mobile.betaVideos.stickerLabel')}</Text>
      <SegmentedControl<StickerChoice>
        accessibilityLabel={t('mobile.betaVideos.stickerLabel')}
        options={[
          { key: 'beta', label: t('mobile.betaVideos.boardSticker') },
          { key: 'text', label: t('mobile.betaVideos.textSticker') },
          { key: 'none', label: t('mobile.betaVideos.noSticker') },
        ]}
        selectedKey={choice}
        onSelect={(style) => {
          if (!busy) {
            setChoice(style);
          }
        }}
      />
      {choice === 'none' ? (
        cameraButton
      ) : (
        <>
          {image !== null && (
            <View style={[styles.preview, { height: choice === 'beta' ? 158 : 88 }]}>
              {image ? (
                <Image
                  accessible
                  accessibilityLabel={common('mobile.highlightShare.stickerPreview')}
                  source={{ uri: image }}
                  style={styles.image}
                  resizeMode="contain"
                />
              ) : (
                <ActivityIndicator accessibilityLabel={common('mobile.highlightShare.loading')} />
              )}
            </View>
          )}
          <Text variant="footnote" tone="secondary" accessibilityLiveRegion="polite">
            {hint}
          </Text>
          <Button
            title={image === null ? common('mobile.highlightShare.retry') : t('mobile.betaVideos.chooseClip')}
            variant="outlined"
            disabled={image === undefined || !!busy}
            loading={!!busy}
            onPress={image === null ? retry : () => void send('reel')}
          />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  preview: {
    ...cardCorners,
    justifyContent: 'center',
    backgroundColor: materialSurfaces.dark.secondaryBackground,
  },
  image: { width: '100%', height: '100%' },
});
