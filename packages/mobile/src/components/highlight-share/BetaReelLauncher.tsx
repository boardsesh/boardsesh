import { SHARED_EVENTS } from '@boardsesh/analytics';
import { materialSurfaces } from '@boardsesh/velvet-tokens';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Platform, StyleSheet, View } from 'react-native';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { cardCorners, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SegmentedControl } from '../SegmentedControl';
import { Text } from '../Text';
import { useHighlightArtwork } from './use-highlight-artwork';

type StickerChoice = 'beta' | 'text' | 'none';
type Props = {
  target: ClimbHighlight;
  caption: string;
  captionCard: ReactNode;
  cameraButton: ReactNode;
  actionVariant: 'filled' | 'outlined';
};

/** Keep the beta sheet mounted for attaching the posted link when the climber returns. */
export default function BetaReelLauncher({ target, caption, captionCard, cameraButton, actionVariant }: Props) {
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
    { reelCaption: caption },
  );

  if (!available?.reel) {
    return (
      <>
        {captionCard}
        {available ? cameraButton : <ActivityIndicator accessibilityLabel={common('mobile.highlightShare.loading')} />}
      </>
    );
  }
  const showBoard = choice === 'beta' && image !== null;
  let hint = Platform.OS === 'ios' ? t('mobile.betaVideos.stickerHintIos') : t('mobile.betaVideos.stickerHint');
  if (feedback === 'invalidClip') {
    hint = common('mobile.highlightShare.clip');
  } else if (image === null || feedback === 'failed') {
    hint = t('mobile.betaVideos.stickerFailed');
  }
  return (
    <>
      <Text variant="subheadline" emphasized>
        {t('mobile.betaVideos.stickerLabel')}
      </Text>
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
      {choice !== 'none' && (
        <>
          <View style={showBoard ? styles.boardRow : undefined}>
            {image !== null && (
              <View style={[styles.preview, choice === 'beta' ? styles.board : styles.text]}>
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
            <Text variant="footnote" style={showBoard ? styles.boardHint : undefined} accessibilityLiveRegion="polite">
              {hint}
            </Text>
          </View>
          <Button
            title={image === null ? common('mobile.highlightShare.retry') : t('mobile.betaVideos.chooseClip')}
            variant={actionVariant}
            size="large"
            icon={image === null ? 'refresh' : 'instagram'}
            style={styles.actionButton}
            ignoreContainerSafeArea
            disabled={image === undefined || !!busy}
            loading={!!busy}
            onPress={image === null ? retry : () => void send('reel')}
          />
        </>
      )}
      {captionCard}
      {choice === 'none' && cameraButton}
    </>
  );
}

const styles = StyleSheet.create({
  actionButton: {
    width: '100%',
  },
  boardRow: {
    flexDirection: 'row',
    gap: spacing[3],
    alignItems: 'center',
  },
  boardHint: { flex: 1 },
  board: { width: '36%', height: 112 },
  text: { height: 88, marginBottom: spacing[2] },
  preview: {
    ...cardCorners,
    justifyContent: 'center',
    backgroundColor: materialSurfaces.dark.secondaryBackground,
  },
  image: { width: '100%', height: '100%' },
});
